// The space wallpaper behind a chat: a hand-drawn doodle tile (stars, moon, rocket, planet) stroked
// in the house green at ~0.2 alpha, encoded once. It repeats at 260 px behind the rooms' messages
// (ChatRoom) and behind the phone's chats (phone/ChatShell).

const SPACE_TILE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='260' viewBox='0 0 260 260'>
<g fill='none' stroke='rgba(74,222,128,0.20)' stroke-width='1.5' stroke-linecap='round'>
<circle cx='36' cy='40' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='214' cy='26' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<circle cx='120' cy='94' r='1.4' fill='rgba(74,222,128,0.16)' stroke='none'/>
<circle cx='190' cy='170' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='58' cy='210' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<path d='M84 22 l0 8 M80 26 l8 0'/>
<path d='M236 120 l0 7 M232.5 123.5 l7 0'/>
<path d='M20 150 l0 6 M17 153 l6 0'/>
<path d='M150 236 l0 8 M146 240 l8 0'/>
<path d='M172 60 a13 13 0 1 0 10 21 a10 10 0 0 1 -10 -21'/>
<circle cx='60' cy='110' r='11'/>
<ellipse cx='60' cy='110' rx='19' ry='5' transform='rotate(-18 60 110)'/>
<g transform='rotate(38 210 214)'>
<path d='M210 200 q6 8 0 22 q-6 -14 0 -22'/>
<path d='M206 216 l-5 6 M214 216 l5 6'/>
<path d='M210 224 l0 6'/>
</g>
<path d='M96 176 q4 -8 12 -8 q2 -6 9 -6 q7 0 9 6 q8 1 8 8 l-38 0 q0 0 0 0' opacity='0.5'/>
</g>
</svg>`;
export const SPACE_TILE_URI = `url("data:image/svg+xml,${encodeURIComponent(SPACE_TILE_SVG)}")`;
