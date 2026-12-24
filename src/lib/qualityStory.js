// Weekly quality story (Rob, AI QA Sync 12/23): turns qa_quality_page() into plain sentences.
// The page and the leader email both use this, so their numbers always match. Nothing here is AI-written.
export const GOAL = 75 // booking rate and card ask rate goal
const MIN = 10 // smallest number of calls a CSR step comparison is based on

export const STEP = {
  introduce: { name: 'the full greeting', title: 'Open with the full greeting', say: b => `Thank you for calling ${b}, this is [name]. How can I help you today?` },
  listen: { name: 'acknowledging the problem', title: 'Acknowledge the problem first', say: () => 'I’m sorry your door is stuck. Let’s get someone out to you.' },
  collect_info: { name: 'collecting full contact details', title: 'Get full details before price or timing', say: () => 'Let me get your name, address, phone and email. Who will be home to approve the work?' },
  sell_expert: { name: 'selling the technician’s visit', title: 'Make the technician the expert', say: () => 'The technician will inspect the door, find the problem and give you options before any work is done.' },
  sell_offer: { name: 'offering a time', title: 'Offer a specific time', say: () => 'I have Thursday between 8 and 10.' },
  sell_ask: { name: 'asking for the booking', title: 'Ask for the booking', say: () => 'Can I get you scheduled for Thursday, 8 to 10?' },
  sell_card: { name: 'asking for the card', title: 'Ask for the card', say: () => 'Perfect! I’ve got your appointment scheduled. What card would you like to put on file?' },
  sell_objection: { name: 'answering hesitation', title: 'Answer the first hesitation', say: () => 'I understand. I can hold that time for you while you check. Would that help?' },
  confirm_thank: { name: 'the recap and thank you', title: 'Recap and thank them', say: () => 'So that’s Thursday, 8 to 10, at your home address. Thank you for calling!' },
}
const REASON = { 'Customer will call back': 'the customer said they’d call back', 'Scheduling/timing conflict': 'the timing didn’t work', 'We\'ll call them back (no appt set)': 'we said we’d call them back', 'Call ended before booking (hold / cut off)': 'the call ended early', 'Needs to speak to homeowner': 'they needed to check with someone at home', 'Quote Request': 'they only wanted a quote', Price: 'price', 'Shopping around / multiple quotes': 'they were shopping around', 'Sent to another team': 'they were sent to another team', 'Wants to think about it': 'they wanted to think about it', Policy: 'a company policy', 'Knowledge Gap': 'the CSR didn’t have the answer' }
// names the way the team says them
const CALLED = { 'Robert Winningham': 'Rob Winningham' }
const called = n => CALLED[n] || n
const HES = { 'Scheduling/timing conflict': 'timing', 'Just wanted info or status': 'just wanting information', 'Trip/diagnostic fee pushback': 'the trip fee', 'Price too high': 'price', 'Needs to talk to spouse/partner': 'needing to check with a spouse', 'Wants to think about it': 'wanting to think about it', 'Getting multiple quotes / shopping': 'getting other quotes' }
export const hesText = k => HES[k] || String(k).toLowerCase()
export const reasonText = k => REASON[k] || String(k).toLowerCase()

const pct = (a, b) => b ? 100 * a / b : null
const r0 = v => Math.round(v)
export const p0 = v => v == null ? '—' : r0(v) + '%'
export const p1 = v => v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1) + '%'
const sum = (l, k) => l.reduce((a, x) => a + (+x[k] || 0), 0)
const list = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]
const first = n => String(n || '').split(' ')[0]
const pts = d => { const n = Math.abs(r0(d)); return `${n} point${n === 1 ? '' : 's'}` }

export function buildStory(d, brand) {
  const c = d.kpis?.cur || {}, p = d.kpis?.prev || {}
  const card = d.card || [], cardP = d.card_prev || []
  const m = {
    qa: { cur: c.avg ?? null, prev: p.avg ?? null },
    booking: { cur: pct(c.booked, c.decided), prev: pct(p.booked, p.decided), a: c.booked || 0, b: c.decided || 0 },
    card: { cur: pct(sum(card, 'asked_cc'), sum(card, 'booked')), prev: pct(sum(cardP, 'asked_cc'), sum(cardP, 'booked')), a: sum(card, 'asked_cc'), b: sum(card, 'booked') },
  }
  const dir = x => x.cur == null || x.prev == null ? null : Math.abs(x.cur - x.prev) < 0.5 ? 0 : x.cur > x.prev ? 1 : -1
  const names = { qa: 'QA score', booking: 'Booking rate', card: 'Card ask rate' }
  const up = Object.keys(m).filter(k => dir(m[k]) === 1).map(k => names[k]), dn = Object.keys(m).filter(k => dir(m[k]) === -1).map(k => names[k])
  const low = l => list(l.map((x, i) => i && x !== 'QA score' ? x.toLowerCase() : x))
  const headline = !up.length && !dn.length ? 'A steady week' : !dn.length ? (up.length === 3 ? 'All three numbers improved' : `${low(up)} improved`) : !up.length ? (dn.length === 3 ? 'All three numbers slipped a little' : `${low(dn)} slipped`) : `${low(up)} improved, ${low(dn)} slipped`
  const steps = (d.steps || []).filter(s => STEP[s.key])

  // people
  const people = (d.agents || []).filter(a => a.n >= 5).map(a => {
    const prev = (d.agent_prev || []).find(x => x.agent === a.name) || {}, cc = card.find(x => x.agent === a.name) || {}, ccp = cardP.find(x => x.agent === a.name) || {}
    const st = (d.agent_steps || []).filter(x => x.agent === a.name && STEP[x.key]).map(x => ({ ...x, r: pct(x.y, x.n), pr: pct(x.py, x.pn), pts: steps.find(s => s.key === x.key)?.points || 5 }))
    const both = st.filter(x => x.n >= MIN && x.pn >= MIN)
    const drop = both.filter(x => x.pr - x.r >= 5).sort((x, y) => (y.pr - y.r) * y.pts * y.n - (x.pr - x.r) * x.pts * x.n)[0]
    const miss = st.filter(x => x.n >= 5).sort((x, y) => (y.n - y.y) * y.pts - (x.n - x.y) * x.pts)[0]
    const gain = both.filter(x => x.r - x.pr >= 8).sort((x, y) => (y.r - y.pr) - (x.r - x.pr))[0]
    return { id: a.name, name: called(a.name), first: first(called(a.name)), n: a.n, qa: a.avg, pqa: a.pn >= MIN && a.n >= MIN ? a.pavg : null,
      book: pct(a.booked, a.decided), booked: a.booked, decided: a.decided, pbook: prev.pdecided >= MIN && a.decided >= MIN ? pct(prev.pbooked, prev.pdecided) : null,
      card: pct(cc.asked_cc, cc.booked), asked: cc.asked_cc || 0, cardOf: cc.booked || 0, pcard: ccp.booked >= MIN && cc.booked >= MIN ? pct(ccp.asked_cc, ccp.booked) : null,
      focus: drop || miss || null, dropped: !!drop, gain }
  })

  // why
  const why = []
  const qd = m.qa.cur != null && m.qa.prev != null ? m.qa.cur - m.qa.prev : 0
  const mover = people.filter(x => x.pqa != null && Math.sign(x.qa - x.pqa) === Math.sign(qd) && Math.abs(x.qa - x.pqa) >= 1).sort((a, b) => b.n * Math.abs(b.qa - b.pqa) - a.n * Math.abs(a.qa - a.pqa))[0]
  const mv = steps.filter(s => s.rate != null && s.prev_rate != null && s.applies >= 20).map(s => ({ ...s, d: s.rate - s.prev_rate }))
  const downs = mv.filter(s => s.d <= -4).sort((a, b) => a.d - b.d).slice(0, 3), ups = mv.filter(s => s.d >= 3).sort((a, b) => b.d - a.d).slice(0, 2)
  if (Math.abs(qd) >= 0.5 && mover) why.push({ t: `${mover.first} moved the QA score the most`, x: `${mover.first} took ${mover.n} of the ${sum(d.agents || [], 'n')} scored calls, with a score that went from ${p1(mover.pqa)} to ${p1(mover.qa)}.` })
  if (downs.length) why.push({ t: `${downs.length === 1 ? 'One step' : 'A few steps'} slipped`, x: downs.map(s => `${STEP[s.key].name} (${s.prev_rate}% to ${s.rate}%)`).join(', ').replace(/^./, x => x.toUpperCase()) + '.' })
  if (ups.length) why.push({ t: 'Some steps got better', x: ups.map(s => `${STEP[s.key].name} (${s.prev_rate}% to ${s.rate}%)`).join(', ').replace(/^./, x => x.toUpperCase()) + '.' })
  const lost = (d.reasons || []).filter(r => r.n > 0), lostN = m.booking.b - m.booking.a
  if (lostN > 0 && lost.length) { const top = lost.slice(0, 2); why.push({ t: `Why ${lostN} booking chance${lostN === 1 ? '' : 's'} didn’t book`, x: `The most common reason${top.length > 1 ? 's' : ''}: ${list(top.map(r => `${reasonText(r.k)} (${r.n})`))}.` }) }

  // wins
  const wins = []
  people.forEach(x => {
    const bits = []
    if (x.card != null && x.cardOf >= 5 && x.card >= GOAL) bits.push(`asked for a card on ${x.asked} of ${x.cardOf} bookings (${p0(x.card)} against a ${GOAL}% goal)`)
    if (x.book != null && x.decided >= 10 && x.book >= GOAL) bits.push(`booked ${x.booked} of ${x.decided} chances (${p0(x.book)})`)
    else if (x.pbook != null && x.book - x.pbook >= 5) bits.push(`raised booking from ${p0(x.pbook)} to ${p0(x.book)}`)
    if (x.pqa != null && x.qa - x.pqa >= 2) bits.push(`raised QA by ${pts(x.qa - x.pqa)}`)
    if (x.gain && bits.length < 2) bits.push(`got better at ${STEP[x.gain.key].name} (${p0(x.gain.pr)} to ${p0(x.gain.r)})`)
    if (bits.length) wins.push({ name: x.name, x: list(bits.slice(0, 2)) + '.' })
  })
  // opportunities
  const opps = []
  if (m.booking.cur != null && m.booking.cur < GOAL) { const need = Math.ceil(m.booking.b * GOAL / 100) - m.booking.a; opps.push({ t: 'Booking', x: `${need} more booking${need === 1 ? '' : 's'} would have reached the ${GOAL}% goal.` }) }
  if (m.card.cur != null && m.card.cur < GOAL) { const need = Math.ceil(m.card.b * GOAL / 100) - m.card.a; opps.push({ t: 'Card asks', x: `${need} more ask${need === 1 ? '' : 's'} would have reached the ${GOAL}% goal. We count the ask, not whether the customer gives the card.` }) }
  const weak = steps.filter(s => s.rate != null && s.applies >= 20).sort((a, b) => a.rate - b.rate)[0]
  if (weak) opps.push({ t: 'Biggest gap in the call', x: `${STEP[weak.key].name.replace(/^./, x => x.toUpperCase())} happened on ${weak.rate}% of the ${weak.applies} calls that needed it.` })

  const calls = (d.calls || []).map(x => ({ ...x, who: called(x.agent), summary: String(x.summary || '').replace(/\b(caller|customer|homeowner) [A-Z][a-z]+( [A-Z][a-z]+)?(?=\s)/g, '$1') }))
  const coach = people.filter(x => x.focus).map(x => ({ ...x, call: calls.find(k => k.kind === 'missed' && k.agent === x.id) || null }))
  return { brand, m, headline, why, wins, opps, coach, calls, lost, hes: (d.objections || []).filter(o => o.n > 0), weekly: d.weekly || [], convs: c.calls || 0, pconvs: p.calls || 0 }
}

// The Monday email for leaders, as simple HTML that pastes cleanly into Outlook.
export function buildEmail(s, { greeting, week, link }) {
  const e = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const was = x => x.prev == null ? '' : Math.abs(x.cur - x.prev) < 0.5 ? ', about the same as the week before' : `, ${x.cur > x.prev ? 'up' : 'down'} from ${p1(x.prev)}`
  const h = t => `<p style="margin:18px 0 6px"><b>${e(t)}</b></p>`, ul = l => `<ul style="margin:0 0 6px;padding-left:22px">${l.map(x => `<li style="margin:4px 0">${x}</li>`).join('')}</ul>`
  const b = s.brand, inMail = s.coach.filter(c => c.focus.n >= 15 && c.n >= 20) // nobody gets called out by email on a handful of calls
  return `<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;color:#1C2421;line-height:1.45"><p>Hi ${e(greeting)},</p>`
    + `<p>Happy Monday! Here’s how ${e(b)}’s calls went last week (${e(week)}), what’s behind the numbers, and what we’re coaching this week.</p>`
    + h('Last week at a glance') + ul([
      `<b>QA score: ${p1(s.m.qa.cur)}</b>${was(s.m.qa)}`,
      `<b>Booking rate: ${p1(s.m.booking.cur)}</b> (${s.m.booking.a} of ${s.m.booking.b} booking chances)${was(s.m.booking)}. Goal: ${GOAL}%`,
      s.m.card.b ? `<b>Card ask rate: ${p1(s.m.card.cur)}</b> (${s.m.card.a} of ${s.m.card.b} eligible bookings)${was(s.m.card)}. Goal: ${GOAL}%` : null].filter(Boolean))
    + (s.why.length ? h('What’s behind it') + ul(s.why.map(w => `<b>${e(w.t)}:</b> ${e(w.x)}`)) : '')
    + (s.wins.length ? h('Wins worth recognizing') + ul(s.wins.map(w => `<b>${e(w.name)}</b> ${e(w.x)}`)) : '')
    + (inMail.length ? h('What we’re coaching this week') + ul(inMail.map(c => `<b>${e(c.name)}:</b> ${e(STEP[c.focus.key].title)}. ${e(focusFact(c))}`)) : '')
    + `<p style="margin:18px 0 6px"><a href="${link}">See the full page, with calls you can listen to</a></p><p>A quick word from you on any of these goes a long way. Thank you for the support!</p><p>Becky</p></div>`
}
export function focusFact(c) {
  const f = c.focus
  return c.dropped ? `Done on ${p0(f.r)} of calls that needed it, down from ${p0(f.pr)}.` : `Done on ${f.y} of ${f.n} calls that needed it.`
}
