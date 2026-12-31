"""Read clear segmented JSON playlists using their original response URL."""
import base64
import hashlib
from http.client import HTTPException
import json
import math
import subprocess
import time
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError


def complete_fragment(data):
    """A size hint may be inaccurate, but a truncated MP4 must still fail."""
    offset = 0
    boxes = set()
    while offset < len(data):
        if len(data) - offset < 8:
            return False
        size = int.from_bytes(data[offset:offset + 4], 'big')
        kind = bytes(data[offset + 4:offset + 8])
        header = 8
        if size == 1:
            if len(data) - offset < 16:
                return False
            size = int.from_bytes(data[offset + 8:offset + 16], 'big')
            header = 16
        if size < header or offset + size > len(data):
            return False
        boxes.add(kind)
        offset += size
    return {b'moof', b'mdat'} <= boxes


def fetch(url, referer, cancel, rate=None, expected=None, sample=False):
    if urlsplit(url).scheme not in ('http', 'https'):
        raise ValueError('分段網址必須使用 HTTP 或 HTTPS。')
    headers = {'User-Agent': 'Mozilla/5.0 StreamLesson/1.3'}
    if referer:
        headers['Referer'] = referer
    for attempt in range(3):
        if cancel.is_set():
            raise InterruptedError()
        try:
            deadline = time.monotonic() + (3 if sample else 30)
            result = bytearray()
            with urlopen(Request(url, headers=headers), timeout=3 if sample else 15) as response:
                while True:
                    if cancel.is_set():
                        raise InterruptedError()
                    if not rate and time.monotonic() > deadline:
                        raise TimeoutError('讀取片源逾時，請重新擷取或重試。')
                    chunk = response.read1(65536)
                    if not chunk:
                        break
                    result.extend(chunk)
                    if sample and len(result) > 8 * 1024 * 1024:
                        raise ValueError('抽樣分段過大。')
                    if len(result) > 64 * 1024 * 1024:
                        raise ValueError('單一分段超過 64 MiB。')
                    if rate:
                        rate['bytes'] += len(chunk)
                        if time.monotonic() - rate['sample'] >= 1:
                            rate['report'](0)
                        if not rate['limit']:
                            continue
                        delay = rate['bytes'] / rate['limit'] - (time.monotonic() - rate['start'])
                        if delay > 0 and cancel.wait(delay):
                            raise InterruptedError()
            if expected is not None and len(result) != int(expected):
                # A playlist's size can be stale; accept only a recognizable media segment.
                if not complete_fragment(result):
                    raise ValueError('分段大小與清單不符，回應亦非可辨認影片分段。請重新擷取片源。')
            if not result:
                raise ValueError('片源回傳空內容，請重新擷取。')
            return bytes(result), response.url
        except HTTPError as error:
            if error.code in (401, 403, 404, 410):
                raise ValueError(f'片源已失效或無法存取（HTTP {error.code}），請重新播放並擷取。') from None
            if sample or attempt == 2:
                raise
            if cancel.wait(attempt + 1):
                raise InterruptedError()
        except InterruptedError:
            raise
        except OSError:
            if sample or attempt == 2:
                raise
            if cancel.wait(attempt + 1):
                raise InterruptedError()


def validate(document):
    if (not isinstance(document, dict) or not isinstance(document.get('video'), list)
            or not document['video'] or not isinstance(document.get('audio', []), list)):
        raise ValueError('無法辨認分段 JSON 清單。')
    for track in document['video'] + document.get('audio', []):
        if (not isinstance(track, dict) or track.get('format') != 'dash'
                or not isinstance(track.get('segments'), list) or not track['segments']):
            raise ValueError('未支援這種 JSON 影片軌。')
        if any(track.get(key) for key in ('drm', 'encryption', 'key_id', 'key', 'pssh')):
            raise ValueError('此影片軌標示內容保護。')
        if not track.get('init_segment'):
            raise ValueError('此 JSON 缺少內嵌初始化分段。')
        init = base64.b64decode(track['init_segment'], validate=True)
        if not init or any(marker in init for marker in (b'pssh', b'sinf', b'tenc', b'encv', b'enca')):
            raise ValueError('此初始化分段含內容保護資訊或無效。')
        for segment in track['segments']:
            if not isinstance(segment, dict) or not isinstance(segment.get('url'), str) or not segment['url']:
                raise ValueError('分段缺少網址。')
    return document


def load(source, cancel):
    payload, final_url = fetch(source['url'], source.get('page', ''), cancel)
    if len(payload) > 4 * 1024 * 1024:
        raise ValueError('JSON 清單超過大小上限。')
    return validate(json.loads(payload)), final_url


def select_tracks(document, quality):
    ceiling = int(quality[:-1]) if quality.endswith('p') and quality[:-1].isdigit() else float('inf')
    videos = [v for v in document['video'] if int(v.get('height', 0)) <= ceiling]
    if not videos:
        raise ValueError('清單沒有符合所選畫質的影片。')
    video = max(videos, key=lambda v: (int(v.get('height', 0)), int(v.get('bitrate', 0))))
    audios = document.get('audio', [])
    selected = [video]
    if audios:
        selected.append(max(audios, key=lambda a: (a.get('audio_primary', False),
                        str(a.get('codecs', '')).startswith('mp4a'), int(a.get('bitrate', 0)))))
    return selected


def positive(value):
    try:
        number = float(value)
        return number if math.isfinite(number) and number > 0 else 0
    except (TypeError, ValueError, OverflowError):
        return 0


def duration_sample(track, data, probe, flags):
    result = subprocess.run([probe, '-v','error','-protocol_whitelist','pipe','-f','mov',
                             '-select_streams','v:0','-show_entries','packet=duration_time',
                             '-of','csv=p=0','pipe:0'], input=base64.b64decode(track['init_segment'])+data,
                            capture_output=True, timeout=3, creationflags=flags, check=True)
    durations = [positive(line.split(b',')[0]) for line in result.stdout.splitlines() if line]
    return sum(durations) if all(durations) else 0


def estimate(document, url, source, cancel, probe, flags):
    # Use only video timing. Audio and video play together.
    chosen = select_tracks(document, '最高可用')
    video = chosen[0]
    segments = video['segments']
    times = [positive(s.get('duration')) for s in segments]
    exact = positive(document.get('duration')) or positive(video.get('duration'))
    if not exact and all(times):
        exact = sum(times)
    n = len(times)
    deadline = time.monotonic() + 9
    sampled = {}
    for track in chosen:
        pieces = track['segments']
        need_size = not positive(track.get('bitrate')) and not all(positive(s.get('size')) for s in pieces)
        if not need_size and (track is not video or exact):
            continue
        base = urljoin(urljoin(url, document.get('base_url','')), track.get('base_url',''))
        lengths = []
        for index in dict.fromkeys([0,len(pieces)//2,len(pieces)-1]):
            need_time = track is video and not exact and not times[index]
            if time.monotonic() >= deadline or not (need_time or need_size):
                continue
            try:
                data, _ = fetch(urljoin(base,pieces[index]['url']),source.get('page',''),cancel,sample=True)
                if not complete_fragment(data):
                    continue
                lengths.append(len(data))
                if need_time:
                    times[index] = duration_sample(video, data, probe, flags)
            except (HTTPException, OSError, ValueError, subprocess.SubprocessError):
                continue
        if lengths:
            sampled[id(track)] = sum(lengths)*len(pieces)/len(lengths)
    # Last segments are often shorter. Do not extrapolate from a tail alone.
    normal = [t for t in times[:-1] if t]
    seconds = exact or (times[0] if n == 1 else 0)
    if not seconds and normal:
        seconds = sum(times) + times.count(0)*sum(normal)/len(normal)
    duration = '未能估算'
    if seconds:
        hours, rest = divmod(round(seconds),3600)
        duration = ('' if exact else '約 ') + f'{hours:02}:{rest//60:02}:{rest%60:02}'
    def track_size(track):
        sizes = [positive(s.get('size')) for s in track['segments']]
        if not all(sizes):
            return positive(track.get('bitrate')) * seconds / 8 or sampled.get(id(track),0)
        return sum(sizes) + len(base64.b64decode(track['init_segment']))
    sizes = {}
    for height in {int(v['height']) for v in document['video']}:
        quality = str(height)+'p'
        parts = [track_size(t) for t in select_tracks(document, quality)]
        if all(parts):
            sizes[quality] = round(sum(parts))
    sizes['最高可用'] = sizes.get(str(int(video['height']))+'p')
    info = f'JSON · {duration} · 最高 {video["height"]}p · {n} 段 · {len(document.get("audio", []))} 條音軌'
    return {'status':'ok','text':info,'sizes':sizes}


def save_track(document, track, manifest_url, destination, source, cancel, rate=None, progress=None, first=False):
    base = urljoin(urljoin(manifest_url, document.get('base_url', '')), track.get('base_url', ''))
    segments = track['segments'][:1] if first else track['segments']
    checkpoint = destination.with_suffix('.progress')
    count = offset = 0
    if not first and checkpoint.exists() and destination.exists():
        count, offset = json.loads(checkpoint.read_text('ascii'))
        if not (0 <= count <= len(segments) and 0 < offset <= destination.stat().st_size):
            raise ValueError('暫存分段不完整，請取消並重新加入。')
        if progress:
            progress(count)
    with open(destination, 'r+b' if offset else 'wb') as output:
        if offset:
            output.seek(offset)
            output.truncate()
        else:
            output.write(base64.b64decode(track['init_segment'], validate=True))
        for index, segment in enumerate(segments[count:], count + 1):
            if cancel.is_set():
                raise InterruptedError()
            data, _ = fetch(urljoin(base, segment['url']), source.get('page', ''), cancel,
                            rate, segment.get('size'))
            output.write(data)
            if not first:
                output.flush()
                temp = checkpoint.with_suffix('.tmp')
                temp.write_text(json.dumps([index, output.tell()]), 'ascii')
                temp.replace(checkpoint)
            if progress:
                progress()


def download(app, job, stage, check_stage):
    document, url = load(job['source'], job['cancel'])
    tracks = select_tracks(document, job['quality'])
    identity = json.dumps([url, document.get('base_url'), tracks], sort_keys=True)
    check_stage(stage, hashlib.sha256(identity.encode()).hexdigest())
    total = sum(len(t['segments']) for t in tracks)
    completed = 0
    rate = {'start': time.monotonic(), 'bytes': 0, 'limit': job['limit'] * 1048576}
    rate['sample'] = rate['start']
    previous = 0
    speed = None
    def report(count=1):
        nonlocal completed, previous, speed
        completed += count
        now = time.monotonic()
        if now - rate['sample'] >= 1:
            speed = (rate['bytes']-previous)/(now-rate['sample'])/1024
            previous, rate['sample'] = rate['bytes'], now
        detail = f'{completed}/{total} 段'
        if speed is not None:
            detail += f' · {speed/1024:.2f} MiB/s'
        app.events.put(('job', job['id'], '下載中', detail, speed))
    rate['report'] = report
    report(0)
    files = []
    for index, track in enumerate(tracks):
        destination = stage / f'track-{index}.mp4'
        save_track(document, track, url, destination, job['source'], job['cancel'], rate, report)
        files.append(destination)
    return files
