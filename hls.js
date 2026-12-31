// Only complete, unencrypted segments. Keep the source container and tracks.
import {checkMp4} from './lists.js'

const fail = (message = 'HLS 清單不完整或格式不受支援。') => { throw new Error(message) }
const gap = '串流出現缺段或時間軸轉換，無法完整合併。'
const protectedMedia = '不支援加密或受保護的 HLS。'
const integer = value => {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value)) fail()
  return +value
}

function attributes(value) {
  const result = Object.create(null)
  const pattern = /([A-Z0-9-]+)=("[^"]*"|[^",]+)(?:,|$)/y
  while (pattern.lastIndex < value.length) {
    const match = pattern.exec(value)
    if (!match || match[1] in result) fail()
    const [, key, raw] = match
    result[key] = raw.startsWith('"') ? raw.slice(1, -1) : raw
  }
  return result
}

function resource(base, uri, range, prev) {
  if (!uri || uri.includes('{$')) fail()
  const ref = new URL(uri, base)
  if (ref.protocol !== 'https:' || ref.username || ref.password || ref.href.length > 8192) fail()
  const url = ref.href
  if (!range) return {url}
  const match = /^(\d+)(?:@(\d+))?$/.exec(range)
  if (!match) fail()
  const size = integer(match[1])
  const start = match[2] !== undefined ? integer(match[2])
    : prev?.url === url && prev.range ? prev.range.end + 1 : fail()
  const end = start + size - 1
  if (!size || !Number.isSafeInteger(end)) fail()
  return {url, range: {start, end}}
}

function parse(url, text) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (lines.shift() !== '#EXTM3U') fail()
  const tracks = [], parts = []
  let variant, duration, range, init, seq, target, ended = false, epoch = 0
  for (const line of lines) {
    const value = line.slice(line.indexOf(':') + 1)
    if (!line.startsWith('#')) {
      if (variant) {
        tracks.push({...variant, url: resource(url, line).url})
        variant = null
      } else {
        if (ended || !duration || tracks.length || parts.length >= 30000) fail()
        parts.push({...resource(url, line, range, parts.at(-1)), duration})
        duration = range = null
      }
    } else if (/^#EXT-X-(?:SESSION-)?KEY\b/.test(line)) {
      if (line !== '#EXT-X-KEY:METHOD=NONE') fail(protectedMedia)
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      if (variant) fail()
      variant = attributes(value)
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const track = attributes(value)
      if (track.TYPE === 'AUDIO' && track.URI) tracks.push({...track, url:resource(url, track.URI).url})
    } else if (line.startsWith('#EXTINF:')) {
      if (duration || variant) fail()
      duration = Number(value.split(',')[0])
      if (!Number.isFinite(duration) || duration <= 0) fail()
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      if (range || !value) fail()
      range = value
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = attributes(value)
      const map = resource(url, a.URI, a.BYTERANGE)
      if (parts.length && JSON.stringify(init) !== JSON.stringify(map)) fail(gap)
      init = map
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      if (seq != null || parts.length) fail()
      seq = integer(value)
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      target = integer(value)
    } else if (line.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE:')) {
      epoch = integer(value)
    } else if (line === '#EXT-X-ENDLIST') {
      ended = true
    } else if (/^#EXT-X-(?:DISCONTINUITY|GAP|SKIP|I-FRAMES-ONLY)(?:$|:)/.test(line)) {
      fail(gap)
    }
  }
  if (variant || duration || range || (tracks.length && parts.length)) fail()
  if (tracks.length) return {tracks}
  if (!parts.length || !Number.isSafeInteger((seq ?? 0) + parts.length)) fail()
  if (!ended && (seq == null || !target || target > 120)) fail('直播缺少有效的分段序號或目標時長。')
  return {parts, init, seq:seq ?? 0, epoch, ended, target}
}

function format(list, audio) {
  if (list.init) return audio ? ['m4a', 'audio/mp4'] : ['mp4', 'video/mp4']
  const path = new URL(list.parts[0].url).pathname.toLowerCase()
  if (path.endsWith('.aac')) return ['aac','audio/aac']
  if (path.endsWith('.mp3')) return ['mp3','audio/mpeg']
  if (/\.(mp4|m4s|m4a|vtt|webvtt|ac3|ec3)$/.test(path)) fail()
  return ['ts','video/mp2t']
}

function validate(chunk, ext) {
  if (!chunk.length) fail(gap)
  if (ext === 'mp4' || ext === 'm4a') return checkMp4(chunk, 'fragment')
  if (ext === 'ts') {
    if (chunk.length % 188) fail('TS 分段長度不正確。')
    for (let i = 0; i < chunk.length; i += 188) {
      if (chunk[i] !== 0x47 || (chunk[i+1] & 128)) fail(gap)
      if (chunk[i+3] & 192) fail(protectedMedia)
    }
    return
  }
  // Packed audio may carry a timed ID3 header before its first audio frame.
  let i = 0
  if (chunk[0] === 73 && chunk[1] === 68 && chunk[2] === 51) {
    i = 10 + chunk.slice(6,10).reduce((n, b) => n * 128 + b, 0)
  }
  if (chunk[i] !== 255 || (chunk[i+1] & 224) !== 224) fail(gap)
}

async function download(track, list, ext, {readText, bytes, write, signal, stopped, progress}) {
  const live = !list.ended
  const load = async () => {
    const fresh = parse(track.url, await readText(track.url))
    if (fresh.tracks || fresh.epoch !== list.epoch || fresh.seq < list.seq ||
        JSON.stringify(fresh.init) !== JSON.stringify(list.init)) fail(gap)
    return fresh
  }
  const fetchPart = async part => {
    const chunk = await bytes(part.url, part.range)
    if (part.range && chunk.length !== part.range.end - part.range.start + 1) fail(gap)
    return chunk
  }
  if (live) list = await load()
  if (list.init) {
    const init = await fetchPart(list.init)
    checkMp4(init, 'init')
    await write(init)
  }
  // Start with the last complete segment at recording time, not the whole DVR window.
  let next = list.seq + (live ? list.parts.length - 1 : 0)
  let count = 0, seconds = 0, last = Date.now()
  while (true) {
    if (next < list.seq || next > list.seq + list.parts.length) fail(gap)
    while (next < list.seq + list.parts.length) {
      signal.throwIfAborted()
      if (live && count && stopped()) return
      const part = list.parts[next - list.seq]
      const chunk = await fetchPart(part)
      validate(chunk, ext)
      await write(chunk)
      next++
      count++
      seconds += part.duration
      last = Date.now()
      progress(live ? `已錄製 ${Math.round(seconds)} 秒 · ${count} 段` : `已處理 ${count} / ${list.parts.length} 段`)
    }
    signal.throwIfAborted()
    if (list.ended || stopped()) return
    if (Date.now() - last > Math.max(30000, list.target * 4000)) fail('直播長時間沒有更新。')
    const poll = Date.now() + Math.max(1000, list.target * 500)
    while (Date.now() < poll) {
      if (stopped()) return
      signal.throwIfAborted()
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    list = await load()
  }
}

export async function hls(url, text, {readText, signal}) {
  const manifest = parse(url, text)
  const tracks = manifest.tracks || [{url}]
  if (tracks.length > 16) fail('HLS 選項過多，請直接貼上所需畫質的播放清單。')
  const unique = [...new Map(tracks.map(track => [track.url, track])).values()]
  let error
  async function inspect(track) {
    signal.throwIfAborted()
    try {
      const list = manifest.tracks ? parse(track.url, await readText(track.url)) : manifest
      if (list.tracks) fail()
      const separate = track.AUDIO && tracks.some(a => a.TYPE === 'AUDIO' && a['GROUP-ID'] === track.AUDIO)
      const audio = track.TYPE === 'AUDIO' || (!track.RESOLUTION && /^(mp4a|opus|ac-3|ec-3)/i.test(track.CODECS || '') && !track.CODECS.includes(','))
      const [ext, mime] = format(list, audio)
      const kind = audio || mime.startsWith('audio/') ? '音訊' : separate ? '影像（音訊另存）' : '串流'
      const title = ['HLS ' + kind, track.NAME, track.LANGUAGE, track.RESOLUTION,
        track.BANDWIDTH && Math.round(integer(track.BANDWIDTH)/1000) + ' kbps'].filter(Boolean).join(' · ')
      const total = Math.round(list.parts.reduce((sum, p) => sum + p.duration, 0))
      const time = Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
      const info = ext.toUpperCase() + (list.ended ? ` · ${time} · ${list.parts.length} 段` : ' · 前景直播錄製')
      return {title, info, ext, mime, live:!list.ended, preview:track.url,
        run:ctx => download(track, list, ext, ctx)}
    } catch (err) {
      signal.throwIfAborted()
      error = err
    }
  }
  const options = []
  for (let i = 0; i < unique.length; i += 3) {
    const batch = await Promise.all(unique.slice(i, i + 3).map(inspect))
    options.push(...batch.filter(Boolean))
  }
  if (!options.length) throw error
  return options
}
