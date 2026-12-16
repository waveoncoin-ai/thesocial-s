import { useEffect, useRef, useState } from "react";

export const photoFormats = ["image/jpeg", "image/png", "image/webp"];
const maxPhotoBytes = 5 * 1024 * 1024;

async function optimizePhoto(file: File): Promise<Blob> {
  if (file.size <= 128 * 1024) return file;
  try {
    const image = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const optimized = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.86));
      return optimized && optimized.size < file.size ? optimized : file;
    } finally {
      image.close();
    }
  } catch {
    return file;
  }
}

function readPhoto(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("The photo could not be read. Choose it again."));
    reader.readAsDataURL(file);
  });
}

export function usePhotoDraft(current?: string | null) {
  const [upload, setUpload] = useState<{ file: File; preview: string } | null>(null);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (upload) return () => URL.revokeObjectURL(upload.preview);
  }, [upload]);

  function choose(file?: File) {
    if (!file) return;
    if (file.size > maxPhotoBytes || (file.type && !photoFormats.includes(file.type))) {
      setError("Choose a JPEG, PNG or WebP photo up to 5 MB.");
      if (input.current) input.current.value = "";
      return;
    }
    setError("");
    setUpload({ file, preview: URL.createObjectURL(file) });
  }

  function reset() {
    setUpload(null);
    setRemoved(false);
    setError("");
    if (input.current) input.current.value = "";
  }

  function clear() {
    reset();
    setRemoved(true);
  }

  async function encode() {
    if (upload) return readPhoto(await optimizePhoto(upload.file));
    return removed ? null : undefined;
  }

  return { file: upload?.file, preview: upload?.preview ?? (removed ? null : current), error, input, choose, clear, reset, encode };
}
