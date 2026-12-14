/*
  Product screenshots used on the homepage.

  Each entry is a real screenshot of the app, taken from a demo account with
  made-up client data, stored in public/landing/. Until a screenshot has been
  captured, `image` is null and the homepage shows a code-drawn panel of the
  same screen instead. To add one, save the optimized file under
  public/landing/ and fill in its path, pixel size and alt text here.
*/

export type ProductShotImage = Readonly<{
  src: string;
  width: number;
  height: number;
  alt: string;
}>;

export type ProductShotId =
  | "today"
  | "clientUpdate"
  | "clientPage"
  | "calendar"
  | "files"
  | "history";

export const PRODUCT_SHOTS: Readonly<Record<ProductShotId, ProductShotImage | null>> = {
  today: null,
  clientUpdate: null,
  clientPage: null,
  calendar: null,
  files: null,
  history: null,
};
