// Static, clear ISO BMFF tracks. Audio and video stay separate, never byte-spliced.
const limit = 20000
const protectedMessage = '清單或分段標示內容保護，無法下載。'
function expect(ok, message = '清單格式不完整或不支援。') {
  if (!ok) throw new Error(message)
}

export function checkMp4(chunk, mode) {
  const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  const decoder = new TextDecoder('latin1'), found = new Set()
  const bad = 'MP4 分段不完整或格式不符。'
  let offset = 0, count = 0
  while (offset < chunk.length) {
    expect(offset + 8 <= chunk.length && ++count <= 10000, bad)
    let length = view.getUint32(offset), header = 8
    const type = decoder.decode(chunk.subarray(offset + 4, offset + 8))
    if (length === 1) {
      expect(offset + 16 <= chunk.length && view.getUint32(offset + 8) === 0, bad)
      length = view.getUint32(offset + 12)
      header = 16
    }
    expect(length >= header && offset + length <= chunk.length, bad)
    if (type === 'moov' || type === 'moof') {
      expect(length > header && length <= 8 * 1024 * 1024, bad)
      const meta = decoder.decode(chunk.subarray(offset + header, offset + length))
      expect(!/pssh|sinf|tenc|encv|enca|senc|seig/.test(meta), protectedMessage)
    }
    expect(!['pssh','sinf','tenc','senc','encv','enca'].includes(type), protectedMessage)
    if (type === 'mdat') expect(length > header, bad)
    found.add(type)
    offset += length
  }
  expect(found.has(mode === 'fragment' ? 'moof' : 'moov'), bad)
  if (mode !== 'init') expect(found.has('mdat'), bad)
}

function option(kind, source, {height, bitrate, seconds, language}, init, parts) {
  const audio = kind === 'audio', label = audio ? '音訊軌' : '視訊軌'
  expect(parts.length && parts.length <= limit, '清單分段數目不支援。')
  const identities = parts.map(p => p.url + '#' + (p.range?.start ?? ''))
  expect(new Set(identities).size === parts.length, '清單出現重複分段。')
  const quality = !audio && +height > 0 ? Number(height) + 'p' : ''
  const rate = +bitrate > 0 ? Math.round(bitrate / 1000) + ' kb/s' : ''
  const duration = +seconds > 0 && isFinite(seconds) ? Math.floor(seconds / 60) + ':' +
    String(Math.floor(seconds % 60)).padStart(2,'0') : ''
  return {
    title: [source, label, quality, language, rate].filter(Boolean).join(' · '),
    info: [audio ? '只有聲音' : '聲畫不合併', duration, parts.length + (init ? ' 段' : ' 個檔案')].filter(Boolean).join(' · '),
    ext: audio ? 'm4a' : 'mp4', mime: kind + '/mp4', live: false, preview: '',
    async run({bytes, write, signal, progress}) {
      async function append(part, mode) {
        if (signal?.aborted) throw new DOMException('已取消', 'AbortError')
        const data = part.inline || await bytes(part.url, part.range)
        if (part.range) expect(data.length === part.range.end - part.range.start + 1, '分段長度不符。')
        checkMp4(data, mode)
        await write(data)
      }
      if (init) await append(init, 'init')
      for (let i = 0; i < parts.length; i++) {
        progress(label + ' · ' + (i + 1) + ' / ' + parts.length)
        await append(parts[i], init ? 'fragment' : 'file')
      }
    }
  }
}

// A small template can expand to millions of URLs. Budget the whole document.
function resolver() {
  let budget = 8 * 1024 * 1024, count = 0
  return (base, path) => {
    expect(typeof path === 'string' && path.trim().length > 0 && path.length <= 8192)
    const ref = new URL(path, base)
    expect(ref.protocol === 'https:' && !ref.username && !ref.password && ref.href.length <= 8192)
    ref.hash = ''
    budget -= ref.href.length
    expect(budget >= 0 && ++count <= 60000, '清單過大，請改用桌面版。')
    return ref.href
  }
}

function clear(data) {
  expect(!['drm','encryption','encrypted','key_id','key','pssh','contentProtection','protection']
    .some(k => data[k]), protectedMessage)
}

export function segmented(url, document) {
  if (!document || typeof document !== 'object') return []
  const kinds = ['video', 'audio']
  if (!kinds.some(k => Array.isArray(document[k]) &&
      document[k].some(t => t?.format === 'dash' || t?.init_segment))) return []
  clear(document)
  expect(!document.live && !document.is_live, '此 JSON 直播格式不支援。')
  const resolve = resolver()
  const root = document.base_url ? resolve(url, document.base_url) : url
  const options = []
  for (const kind of kinds) {
    const tracks = document[kind] ?? []
    expect(Array.isArray(tracks) && tracks.length <= 100)
    for (const track of tracks) {
      expect(track?.format === 'dash' && Array.isArray(track.segments) && track.segments.length <= limit)
      clear(track)
      expect(typeof track.init_segment === 'string' && track.init_segment.length <= 4000000)
      const inline = Uint8Array.from(atob(track.init_segment), c => c.charCodeAt(0))
      checkMp4(inline, 'init')
      const base = track.base_url ? resolve(root, track.base_url) : root
      const parts = track.segments.map(s => {
        expect(s && typeof s === 'object' && !s.range && !s.byte_range)
        clear(s)
        return {url: resolve(base, s.url)}
      })
      const seconds = +document.duration || +track.duration ||
        (track.segments.every(s => +s.duration > 0) && track.segments.reduce((d,s) => d + Number(s.duration), 0))
      options.push(option(kind, 'JSON', {...track, seconds}, {inline}, parts))
    }
  }
  return options
}

const children = (node, name) => [...node.children].filter(e => e.localName === name)
function child(node, name) {
  const items = children(node, name)
  expect(items.length <= 1)
  return items[0]
}
function integer(s, min = 0) {
  expect(/^-?\d+$/.test(s) && Number.isSafeInteger(+s) && +s >= min)
  return +s
}
function secondsOf(value) {
  if (!value) return 0
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(value)
  expect(m)
  return (Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0)
}
function listPart(resolve, base, element, pathName, rangeName) {
  const path = element.getAttribute(pathName), value = element.getAttribute(rangeName)
  expect(path || value)
  const part = {url: resolve(base,path || base)}
  if (value) {
    const m = /^(\d+)-(\d+)$/.exec(value)
    expect(m)
    part.range = {start: integer(m[1]), end: integer(m[2], +m[1])}
  }
  return part
}

function templateParts(resolve, base, templates, rep, seconds) {
  const attr = key => templates.find(n => n.hasAttribute(key))?.getAttribute(key)
  const scale = integer(attr('timescale') ?? 1, 1), first = integer(attr('startNumber') ?? 1)
  const timeline = templates.map(t => child(t,'SegmentTimeline')).find(Boolean)
  const media = attr('media'), init = attr('initialization')
  expect(media && init && media.length <= 8192 && init.length <= 8192)
  const parts = []
  function expand(pattern, time, number) {
    const path = pattern.replace(/\$\$|\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d{1,2})d)?\$|\$/g,
      (token, field, pad) => {
        if (token === '$$') return '$'
        const value = {RepresentationID: rep.getAttribute('id'), Bandwidth: rep.getAttribute('bandwidth'),
          Number: number, Time: time}[field]
        expect(value != null && String(value).length <= 200)
        return String(value).padStart(Number(pad) || 0, '0')
      })
    return {url: resolve(base, path)}
  }
  const start = integer(attr('presentationTimeOffset') ?? 0)
  let time = 0
  function add(count, duration) {
    expect(count > 0 && count <= limit - parts.length && Number.isSafeInteger(time + count * duration))
    for (let i = 0; i < count; i++) {
      parts.push(expand(media,time,first + parts.length))
      time += duration
    }
  }
  if (timeline) {
    const entries = children(timeline,'S')
    entries.forEach((s,i) => {
      const duration = integer(s.getAttribute('d'),1), repeat = integer(s.getAttribute('r') ?? 0,-1)
      if (s.hasAttribute('t')) time = integer(s.getAttribute('t'))
      const next = entries[i+1]
      if (repeat >= 0) add(repeat + 1,duration)
      else {
        const end = next ? integer(next.getAttribute('t')) : start + seconds * scale
        expect(next || seconds > 0)
        add(Math.ceil((end - time) / duration), duration)
      }
    })
  } else {
    const duration = integer(attr('duration'),1)
    const end = attr('endNumber')
    expect(!start, '此清單需要明確分段時間。')
    add(end == null ? Math.ceil(seconds * scale / duration) : integer(end,first) - first + 1, duration)
  }
  return {init: expand(init), parts, seconds: seconds || (time - start) / scale}
}

export function dash(url, text) {
  expect(!/<!DOCTYPE|<!ENTITY/i.test(text))
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const root = doc.documentElement
  expect(root.localName === 'MPD' && !doc.querySelector('parsererror'))
  expect(!doc.getElementsByTagNameNS('*','ContentProtection').length &&
    !/\b(?:pssh|default_KID|encrypted|protectionHeader)\b/i.test(text), protectedMessage)
  expect((root.getAttribute('type') || 'static') === 'static', 'DASH 暫只支援已完結影片。')
  const period = child(root,'Period')
  expect(period && !secondsOf(period.getAttribute('start')), '暫只支援單一時段 DASH。')
  const seconds = secondsOf(period.getAttribute('duration') || root.getAttribute('mediaPresentationDuration'))
  const options = []
  const resolve = resolver()
  for (const set of children(period,'AdaptationSet')) {
    for (const rep of children(set,'Representation')) {
      const nodes = [root,period,set,rep]
      const attr = name => rep.getAttribute(name) ?? set.getAttribute(name)
      const mime = attr('mimeType'), kind = attr('contentType') || mime?.split('/')[0]
      if (!['video','audio'].includes(kind) || (mime && mime !== kind + '/mp4')) continue
      let base = url
      for (const n of nodes) {
        const ref = children(n,'BaseURL')[0]
        if (ref) base = resolve(base,ref.textContent.trim())
      }
      const templates = nodes.map(n => child(n,'SegmentTemplate')).filter(Boolean).reverse()
      const lists = nodes.map(n => child(n,'SegmentList')).filter(Boolean)
      expect(!templates.length || !lists.length)
      let plan
      if (templates.length) plan = templateParts(resolve, base, templates, rep, seconds)
      else if (lists.length) {
        const list = lists[0], init = child(list,'Initialization')
        expect(lists.length === 1 && init)
        plan = {init: listPart(resolve,base,init,'sourceURL','range'),
          parts: children(list,'SegmentURL').map(n => listPart(resolve,base,n,'media','mediaRange'))}
      } else {
        expect(children(rep,'BaseURL').length && base !== url)
        plan = {parts: [{url:base}]}
      }
      expect(options.length < 100)
      options.push(option(kind,'DASH',{height:attr('height'), bitrate:attr('bandwidth'),
        language:attr('lang'), seconds:plan.seconds || seconds}, plan.init, plan.parts))
    }
  }
  expect(options.length, '清單內未找到支援的 MP4 音訊或視訊軌。')
  return options
}
