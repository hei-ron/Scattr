document.getElementById('load').onclick=e=>{
  document.querySelector('video').src='./demo/tide.m3u8'
  document.querySelector('audio').src='./demo/chime.mp3'
  document.getElementById('players').hidden=false
  e.currentTarget.hidden=true
}
