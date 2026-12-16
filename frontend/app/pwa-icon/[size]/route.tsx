import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export async function GET(_: Request, context: { params: Promise<{ size: string }> }) {
  const { size } = await context.params;
  const pixels = size === "192" ? 192 : 512;
  let logoDataUrl: string | null = null;
  try {
    const raw = await readFile(join(process.cwd(), "public", "the-socials-logo.png"));
    logoDataUrl = `data:image/png;base64,${raw.toString("base64")}`;
  } catch {
    logoDataUrl = null;
  }

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        background: "#FFF7ED",
        padding: Math.round(pixels * 0.14),
      }}
    >
      {logoDataUrl ? (
        <img
          src={logoDataUrl}
          alt=""
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
        />
      ) : (
        <span
          style={{
            color: "#352017",
            fontWeight: 800,
            fontSize: pixels * 0.34,
            letterSpacing: -pixels * 0.03,
          }}
        >
          TS
        </span>
      )}
    </div>,
    { width: pixels, height: pixels, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
