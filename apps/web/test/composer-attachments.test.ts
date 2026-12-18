import { Attachment, type AttachmentUpload, attachmentLimitBytes } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { filesToAttachments, toInputAttachments } from "@/components/composer/attachments";

/** An upload that answers with a fresh id per file, recording what it was given. */
function fakeUpload() {
  const uploaded: string[] = [];
  const upload = async (file: File): Promise<AttachmentUpload> => {
    uploaded.push(file.name);
    return {
      uploadId: `00000000-0000-4000-8000-00000000000${uploaded.length}`,
      name: file.name,
      mediaType: file.type || "application/octet-stream",
      sizeBytes: file.size,
    };
  };
  return { upload, uploaded };
}

describe("composer file attachments", () => {
  it("uploads each file and sends it by upload id, with its name as the path", async () => {
    const pdf = new File(["%PDF-1.4"], "отчёт.pdf", { type: "application/pdf" });
    const untyped = new File(["a,b"], "data.csv");
    const { upload, uploaded } = fakeUpload();
    const { attachments, tooLarge, failed } = await filesToAttachments([pdf, untyped], 100, upload);
    expect(tooLarge).toEqual([]);
    expect(failed).toEqual([]);
    expect(uploaded).toEqual(["отчёт.pdf", "data.csv"]);
    const input = toInputAttachments(attachments);
    expect(input).toEqual([
      {
        type: "file",
        path: "отчёт.pdf",
        name: "отчёт.pdf",
        mediaType: "application/pdf",
        source: { type: "upload", uploadId: "00000000-0000-4000-8000-000000000001" },
      },
      {
        type: "file",
        path: "data.csv",
        name: "data.csv",
        source: { type: "upload", uploadId: "00000000-0000-4000-8000-000000000002" },
      },
    ]);
    for (const a of input) expect(Attachment.safeParse(a).success).toBe(true);
  });

  it("leaves out files over the limit without uploading them, and names failed uploads", async () => {
    const big = new File(["x"], "video.mov");
    Object.defineProperty(big, "size", { value: attachmentLimitBytes(5) + 1 });
    const small = new File(["ok"], "ok.txt", { type: "text/plain" });
    const broken = new File(["no"], "broken.txt", { type: "text/plain" });
    const { upload, uploaded } = fakeUpload();
    const { attachments, tooLarge, failed } = await filesToAttachments(
      [big, small, broken],
      5,
      async (file) => {
        if (file.name === "broken.txt") throw new Error("disk full");
        return upload(file);
      },
    );
    expect(tooLarge).toEqual(["video.mov"]);
    expect(uploaded).toEqual(["ok.txt"]);
    expect(failed).toEqual([{ name: "broken.txt", message: "disk full" }]);
    expect(attachments.map((a) => a.name)).toEqual(["ok.txt"]);
  });
});
