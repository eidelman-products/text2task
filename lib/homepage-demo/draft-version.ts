export const DEMO_DRAFT_SCHEMA = "homepage-demo-draft-v1";
export const DEMO_ENGINES = { text: "text-extraction-v1", image: "image-extraction-v1" };

export function matchesDemoDraft(input: string, schema: string, engine: string) {
  return (input === "text" || input === "image") &&
    schema === DEMO_DRAFT_SCHEMA && engine === DEMO_ENGINES[input];
}
