import React, { useId } from 'react'

// Original illustrations for vision board tiles (12/28/2026). Each fills its tile at any shape.
const S = ({ sky, children, id }) => (
  <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{sky.map((c, i) => <stop key={i} offset={i / (sky.length - 1)} stopColor={c} />)}</linearGradient></defs>
    <rect width="400" height="300" fill={`url(#${id})`} />{children}
  </svg>
)
const rays = (x, y, n, r, c, o) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2, w = Math.PI / n / 2
  return <path key={i} d={`M${x} ${y}L${x + r * Math.cos(a - w)} ${y + r * Math.sin(a - w)}L${x + r * Math.cos(a + w)} ${y + r * Math.sin(a + w)}Z`} fill={c} opacity={o} />
})
const cloud = (x, y, k, c = '#fff', o = 0.9) => <g transform={`translate(${x} ${y}) scale(${k})`} fill={c} opacity={o}><ellipse cx="0" cy="0" rx="46" ry="15" /><circle cx="-14" cy="-11" r="17" /><circle cx="12" cy="-15" r="21" /></g>
const bird = (x, y, k = 1, c = '#12343f') => <path key={x + '-' + y} d={`M${x - 11 * k} ${y - 4 * k}q${6 * k} ${-5 * k} ${11 * k} ${4 * k}q${5 * k} ${-9 * k} ${11 * k} ${-4 * k}`} fill="none" stroke={c} strokeWidth={2.4 * k} strokeLinecap="round" />
const flower = (x, y, h, c, k = 1) => <g key={x}><path d={`M${x} 300Q${x + 5} ${y + h / 2} ${x} ${y}`} stroke="#1d5a43" strokeWidth="3" fill="none" /><g transform={`translate(${x} ${y}) scale(${k})`}>{[0, 72, 144, 216, 288].map(a => <ellipse key={a} cx="0" cy="-9" rx="6" ry="10" fill={c} transform={`rotate(${a})`} />)}<circle r="5" fill="#ffd166" /></g></g>

const DRAW = {
  sunrise: (id) => <S id={id} sky={['#1d5470', '#f28f6b', '#ffd08a']}>{rays(200, 190, 18, 420, '#ffe9b8', 0.16)}<circle cx="200" cy="190" r="50" fill="#fff0c4" /><path d="M0 200Q100 150 210 195T400 175V300H0Z" fill="#c8615a" /><path d="M0 235Q120 185 230 225T400 215V300H0Z" fill="#7d3f58" /><path d="M0 268Q140 230 260 258T400 250V300H0Z" fill="#352b49" />{[bird(90, 78), bird(122, 62, 0.8), bird(298, 92, 0.9)]}</S>,
  hill: (id) => <S id={id} sky={['#27476e', '#d98a8f', '#ffd9a0']}>{rays(272, 118, 16, 400, '#fff3cf', 0.17)}<circle cx="272" cy="118" r="38" fill="#fff4d2" /><path d="M0 230Q90 190 180 205T400 160V300H0Z" fill="#8a6a86" /><path d="M60 300Q170 235 272 160Q340 185 400 235V300Z" fill="#3f4f6b" /><path d="M0 262Q100 235 200 262T400 262V300H0Z" fill="#26364f" /><path d="M176 300Q250 262 224 238T266 178L274 178Q246 220 262 240T236 300Z" fill="#f6dcae" /><path d="M266 84h11v24h22v11h-22v52h-11v-52h-22v-11h22Z" fill="#2a2338" /></S>,
  lighthouse: (id) => <S id={id} sky={['#0b2233', '#1c4a63', '#3d7f92']}><path d="M282 92L0 20V150Z" fill="#fff1b8" opacity=".5" /><path d="M282 92L400 66V128Z" fill="#fff1b8" opacity=".45" /><path d="M268 104h28l9 116h-46Z" fill="#fdf4e6" /><path d="M265.500 135h33l1.700 24h-36.500Z" fill="#e0564a" /><path d="M262 184h40l1.600 22h-43.300Z" fill="#e0564a" /><rect x="266" y="82" width="32" height="20" rx="3" fill="#ffd45e" /><path d="M262 82h40l-20-18Z" fill="#c43f3a" /><path d="M200 240Q230 205 282 212T400 226V300H200Z" fill="#152a35" /><path d="M0 235q34-22 68 0t68 0t68 0t68 0t68 0t68 0V300H0Z" fill="#17596b" /><path d="M-30 262q34-20 68 0t68 0t68 0t68 0t68 0t68 0t68 0V300H-30Z" fill="#0f3f4f" /></S>,
  sprout: (id) => <S id={id} sky={['#ffe08f', '#ffd0a0', '#ffc38f']}><circle cx="300" cy="86" r="42" fill="#fff6d8" /><path d="M0 238Q200 200 400 238V300H0Z" fill="#6e4030" /><path d="M0 262Q200 236 400 262V300H0Z" fill="#4c2b25" /><path d="M200 230Q194 160 200 84" stroke="#1c7350" strokeWidth="9" fill="none" strokeLinecap="round" /><path d="M199 176Q130 180 112 120Q180 116 199 176Z" fill="#2a9d6a" /><path d="M199 142Q262 146 284 92Q216 84 199 142Z" fill="#38b57d" /><path d="M200 98Q160 84 164 38Q206 50 200 98Z" fill="#57c98f" /></S>,
  garden: (id) => <S id={id} sky={['#8fd6e8', '#d6f1ec', '#fdf0c9']}><circle cx="78" cy="70" r="34" fill="#ffd166" />{cloud(290, 74, 1.1)}<path d="M0 210Q110 170 220 205T400 190V300H0Z" fill="#7cc48f" /><path d="M0 245Q140 212 260 240T400 232V300H0Z" fill="#3f9a6b" />{[flower(42, 196, 90, '#ef6f6c', 1.3), flower(98, 160, 120, '#f7a1b5', 1.6), flower(156, 206, 80, '#fff', 1.2), flower(212, 146, 130, '#e85d9e', 1.8), flower(268, 196, 90, '#ff9f45', 1.35), flower(322, 160, 120, '#8f6ed5', 1.6), flower(368, 206, 80, '#ef6f6c', 1.2)]}</S>,
  river: (id) => <S id={id} sky={['#f7b267', '#ffd9a0', '#ffeccb']}><path d="M0 150L80 70L150 140L230 48L320 142L400 88V300H0Z" fill="#3c6e80" /><path d="M230 48L200 83L222 92L238 78L262 84Z" fill="#fff" /><path d="M80 70L58 92L80 98L98 88Z" fill="#fff" /><path d="M0 165Q200 125 400 165V300H0Z" fill="#2f8f6b" /><g fill="#26b4cf"><path d="M205 146Q120 190 40 300H150Q160 210 211 146Z" /><path d="M213 146Q222 210 180 300H262Q256 210 217 146Z" /><path d="M221 146Q300 190 370 300H290Q274 200 219 146Z" /></g><g stroke="#c8f5fb" strokeWidth="3" strokeLinecap="round" fill="none" opacity=".85"><path d="M100 262q14-20 26-34" /><path d="M222 262q2-22 0-36" /><path d="M318 262q-12-22-24-36" /></g></S>,
  summit: (id) => <S id={id} sky={['#0d4f7c', '#4aa5c9', '#ffdca6']}><path d="M-20 300L110 130L190 220L250 170L420 300Z" fill="#6fa6bb" /><path d="M40 300L214 72L390 300Z" fill="#1f4c63" /><path d="M214 72L166 135L190 128L206 148L226 126L244 142L262 134Z" fill="#fff" /><path d="M214 72L390 300H238Z" fill="#173b4e" opacity=".6" /><path d="M214 74V26" stroke="#fff" strokeWidth="4" /><path d="M216 26h44l-12 12l12 12h-44Z" fill="#ff6b57" />{cloud(70, 196, 1.1)}{cloud(330, 214, 1.2)}</S>,
  stars: (id) => <S id={id} sky={['#0a1030', '#1c2f6b', '#4b5fae']}>{[[30, 40], [90, 24], [150, 60], [350, 36], [300, 22], [380, 110], [20, 130], [230, 30], [180, 120], [60, 90], [330, 150]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 3 ? 1.6 : 2.6} fill="#fff" opacity=".85" />)}<path d="M70 170L140 105L205 145L262 78L332 108" stroke="#00E6E6" strokeWidth="2" fill="none" opacity=".8" />{[[70, 170], [140, 105], [205, 145], [262, 78], [332, 108]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="13" fill="#00E6E6" opacity=".25" /><circle cx={x} cy={y} r="5.5" fill="#e8ffff" /></g>)}<path d="M0 252L70 205L130 240L210 190L300 246L400 200V300H0Z" fill="#0b1433" /></S>,
  ocean: (id) => <S id={id} sky={['#29a3c4', '#8fdbe0', '#fff0c9']}><circle cx="296" cy="84" r="36" fill="#fff7da" />{cloud(96, 78, 1)}<rect y="150" width="400" height="80" fill="#1282a2" /><path d="M0 172q25-9 50 0t50 0t50 0t50 0t50 0t50 0t50 0t50 0V240H0Z" fill="#0f6c8c" /><path d="M176 156h58l-12 20h-36Z" fill="#fff" /><path d="M203 152V86L240 148Z" fill="#fff" /><path d="M198 152V98L170 148Z" fill="#ff8a66" /><path d="M0 222Q110 200 220 222T400 212V300H0Z" fill="#eafafa" /><path d="M0 232Q110 210 220 232T400 222V300H0Z" fill="#f6d49b" /></S>,
  home: (id) => <S id={id} sky={['#1f2c56', '#7a4f86', '#f59f7c']}><circle cx="330" cy="58" r="20" fill="#fff3d0" /><path d="M0 214Q120 180 240 208T400 196V300H0Z" fill="#33304f" /><path d="M118 216V140L200 82L282 140V216Z" fill="#f3e0c4" /><path d="M104 148L200 74L296 148" fill="none" stroke="#5a2f3e" strokeWidth="13" strokeLinejoin="round" strokeLinecap="round" /><rect x="240" y="76" width="17" height="40" fill="#5a2f3e" /><rect x="184" y="166" width="32" height="50" rx="16" fill="#b4503f" /><g fill="#ffcf5c"><rect x="136" y="156" width="32" height="30" rx="3" /><rect x="232" y="156" width="32" height="30" rx="3" /><circle cx="200" cy="124" r="12" /></g><path d="M184 216h32l34 84H150Z" fill="#ffcf5c" opacity=".35" /><circle cx="66" cy="172" r="34" fill="#28405a" /><rect x="62" y="190" width="8" height="36" fill="#1f2a3f" /><circle cx="342" cy="176" r="28" fill="#28405a" /><rect x="338" y="190" width="8" height="30" fill="#1f2a3f" /></S>,
  plane: (id) => <S id={id} sky={['#0077B6', '#58b9dc', '#ffe0b3']}><circle cx="78" cy="210" r="40" fill="#fff4cf" />{cloud(330, 70, 1.1, '#fff', .8)}{cloud(110, 80, .8, '#fff', .7)}<path d="M20 232Q130 210 214 138" stroke="#fff" strokeWidth="3" strokeDasharray="3 11" strokeLinecap="round" fill="none" /><g transform="translate(244 118) rotate(-28)" fill="#fff"><path d="M-46-7H34Q56-7 60 0Q56 8 34 8H-46Z" /><path d="M10 4L-18 46H-32L-14 4Z" fill="#dff3fa" /><path d="M10-4L-14-38H-27L-12-4Z" /><path d="M-36-4L-54-28H-64L-52-4Z" fill="#ff8a66" /></g>{cloud(60, 286, 2, '#fff', 1)}{cloud(210, 296, 2.2, '#fff', 1)}{cloud(350, 284, 2, '#fff', 1)}</S>,
}
export const SCENES = [['sunrise', 'Sunrise'], ['hill', 'Hilltop cross'], ['lighthouse', 'Lighthouse'], ['home', 'Home'], ['plane', 'Travel'], ['ocean', 'Ocean'], ['summit', 'Summit'], ['river', 'Rivers'], ['sprout', 'New growth'], ['garden', 'Garden'], ['stars', 'Stars']]
export function Scene({ name }) { const id = 'sc' + useId().replace(/:/g, ''); return (DRAW[name] || DRAW.sunrise)(id) }

// Words that point to a picture, so a new goal looks good without picking anything.
const HINTS = [['hill', /jesus|christ|cross|walk with/i], ['home', /family|home|house|kids|marriage|husband|wife/i], ['plane', /travel|trip|vacation|fly/i], ['lighthouse', /fear|courage|brave|storm/i], ['river', /stream|flow|income/i], ['stars', /tech|dream|launch|build/i], ['garden', /team|friend|people|communit/i], ['summit', /leader|win|best|award|promot|certif/i], ['sprout', /grow|profit|debt|learn|health/i], ['ocean', /free|peace|rest|beach/i], ['sunrise', /timing|new|morning|hope|trust/i]]
const NUMBER = /^((?:\$\s?)?\d[\d,.]*\s?(?:million|billion|thousand|[kmb](?=\+|\s))?\s?[%+]*)\s+(.+)$/i
const QUOTE = /^["“](.+?)["”]\s*(?:[—–-]+\s*(.+))?$/s

// Decide how each tile looks. Someone's own choice always wins; a picture is not repeated by itself.
export function dress(tiles) {
  const used = new Set(tiles.map(t => t.look).filter(Boolean)); let n = 0
  return tiles.map(t => {
    const body = t.body || '', look = t.look || 'auto'
    if (t.image_path) return { ...t, kind: 'photo' }
    const q = body.match(QUOTE), num = body.match(NUMBER)
    if (look === 'note' || look === 'color') return { ...t, kind: look }
    if (look.startsWith('scene:')) return { ...t, kind: 'scene', scene: look.slice(6) }
    if (q) return { ...t, kind: 'quote', a: q[1], b: q[2] }
    if (num) return { ...t, kind: 'number', a: num[1].trim(), b: num[2], tone: n++ }
    const hit = HINTS.find(([k, re]) => re.test(body) && !used.has('scene:' + k))
    if (hit) { used.add('scene:' + hit[0]); return { ...t, kind: 'scene', scene: hit[0] } }
    return { ...t, kind: 'note' }
  })
}
