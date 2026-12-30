// What an interval is called on screen: "Appointment Setter" or "LSA" (Becky 12/30).
// The saved title keeps the client name ("GarageCo: LSA Chat") because the trade board, fill rates, scorecards and billing match on it.
export function intervalTitle(role) {
  const s = String(role || '').trim(), i = s.indexOf(':')
  const t = i > 0 && i < 40 ? s.slice(i + 1).trim() || s : s
  return /^lsa chats?$/i.test(t) ? 'LSA' : t
}
