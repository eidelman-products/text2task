const activityStamp = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short" });

export function activityTime(value: string, now = Date.now()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { label: "Recently", title: undefined };
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  const label = hours >= 24 ? Math.floor(hours / 24) + "d ago"
    : hours >= 1 ? hours + "h ago" : minutes > 0 ? minutes + "m ago" : "Just now";
  return { label, title: activityStamp.format(date) };
}
