import { describe, expect, it } from "vitest";
import { attachmentName, attachmentPath, isAttachment } from "./attachments";

describe("links to attached files", () => {
  it("are the addresses under files/", () => {
    expect(isAttachment("files/n1/a.pdf")).toBe(true);
    expect(isAttachment("./files/n1/a.pdf")).toBe(true);
    expect(isAttachment("https://example.com/files/a")).toBe(false);
    expect(isAttachment("notes/files/a")).toBe(false);
  });

  it("name the file, with spaces and brackets, written plainly or encoded", () => {
    expect(attachmentName("files/n1/G1 (AE).pdf")).toBe("G1 (AE).pdf");
    expect(attachmentName("files/n1/G1%20(AE).pdf")).toBe("G1 (AE).pdf");
    expect(attachmentName("files/n1/slides/")).toBe("slides");
    expect(attachmentPath("files/n1/G1%20(AE).pdf#page=2")).toBe("files/n1/G1 (AE).pdf");
    expect(attachmentPath("files/n1/100%.pdf")).toBeNull();
  });
});
