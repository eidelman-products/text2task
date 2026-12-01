import { describe, expect, it } from "vitest";
import { isStoragePathOwnedBy } from "./share-storage-path.server";

const USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const OWN_PATH = `${USER_ID}/project/task-12/550e8400-e29b-41d4-a716-446655440001.pdf`;

describe("isStoragePathOwnedBy", () => {
  it("accepts a generated file path under the owner's exact folder", () => {
    expect(isStoragePathOwnedBy(OWN_PATH, USER_ID)).toBe(true);
  });

  it("allows dots within ordinary path segments", () => {
    expect(isStoragePathOwnedBy(`${USER_ID}/project/report..draft.pdf`, USER_ID)).toBe(true);
  });

  it.each([
    ["another owner", "550e8400-e29b-41d4-a716-446655440002/project/file.pdf"],
    ["a lookalike owner prefix", `${USER_ID}X/project/file.pdf`],
    ["a leading slash", `/${OWN_PATH}`],
    ["a parent segment", `${USER_ID}/project/../file.pdf`],
    ["a current-directory segment", `${USER_ID}/./file.pdf`],
    ["a trailing parent segment", `${USER_ID}/project/..`],
    ["an encoded dot", `${USER_ID}/project/%2E/file.pdf`],
    ["an encoded slash", `${USER_ID}/project%2ffile.pdf`],
    ["an encoded backslash", `${USER_ID}/project%5Cfile.pdf`],
    ["a backslash", `${USER_ID}/project\\file.pdf`],
    ["an empty middle segment", `${USER_ID}//file.pdf`],
    ["an empty final segment", `${USER_ID}/project/`],
    ["a bare owner folder", USER_ID],
    ["a newline", `${USER_ID}/project/file\n.pdf`],
    ["a null byte", `${USER_ID}/project/file\0.pdf`],
    ["a C1 control character", `${USER_ID}/project/file\u0085.pdf`],
    ["an empty path", ""],
    ["a null path", null],
    ["a missing path", undefined],
    ["a non-string path", 42],
  ])("rejects %s", (_case, storagePath) => {
    expect(isStoragePathOwnedBy(storagePath, USER_ID)).toBe(false);
  });
});
