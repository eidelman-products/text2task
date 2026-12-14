export const dayNames = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun";
const monthNames = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
export const datePattern = new RegExp(
  String.raw`\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|(?:` + monthNames +
  String.raw`)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:` + monthNames +
  String.raw`)(?:,?\s+\d{4})?|(?:(?:next|this)\s+)?(?:` + dayNames +
  String.raw`)|today|tomorrow|(?:end of|next|this)\s+(?:the\s+)?(?:week|month|year)|(?:in|within)\s+\d+\s+(?:days?|weeks?|months?))\b` +
  String.raw`|(?<!\p{L})(?:מחרתיים|מחר|היום|(?:יום\s+)?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?:\s+הבא)?|סוף\s+(?:השבוע|החודש)|\d{1,2}\s+ב(?:ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר))(?!\p{L})`,
  "giu",
);
