const RTL_LETTER = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

export function resolveClientShareDirection(
  direction: "auto" | "ltr" | "rtl",
  title: string | null,
  tasks: readonly { title: string }[],
): "ltr" | "rtl" {
  if (direction !== "auto") return direction;

  const firstLetter = title?.match(/\p{Letter}/u)?.[0] ??
    tasks.map((task) => task.title.match(/\p{Letter}/u)?.[0]).find(Boolean);
  return firstLetter && RTL_LETTER.test(firstLetter) ? "rtl" : "ltr";
}
