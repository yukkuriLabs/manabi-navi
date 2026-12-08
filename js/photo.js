// 解答写真の圧縮と提出制限
// Firestoreは1ドキュメント1MBが上限のため、写真を約650KB以下に圧縮する。

export const MAX_PHOTOS_PER_TEST = 3; // 1テストあたりの提出枚数上限

const MAX_WIDTH = 1600;      // 縦横の最大サイズ（px）
const START_QUALITY = 0.72;  // JPEG品質（開始値）
const MIN_QUALITY = 0.4;
const MAX_BASE64_CHARS = 860_000; // base64文字数の上限（≈645KBの画像）

async function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* fallthrough */
    }
    try {
      return await createImageBitmap(file);
    } catch {
      /* fallthrough */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("画像を読み込めませんでした"));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 画像ファイルを圧縮して data URL で返す。
 * @returns {Promise<{dataUrl: string, width: number, height: number}>}
 */
export async function compressImage(file) {
  if (!file || typeof file.type !== "string" || !file.type.startsWith("image/")) {
    throw new Error("画像ファイルを選択してください");
  }

  const bitmap = await loadBitmap(file);
  const baseW = bitmap.width || 1;
  const baseH = bitmap.height || 1;

  let scale = Math.min(1, MAX_WIDTH / Math.max(baseW, baseH));
  let quality = START_QUALITY;
  let dataUrl = "";
  let width = baseW;
  let height = baseH;

  for (let i = 0; i < 6; i++) {
    width = Math.max(1, Math.round(baseW * scale));
    height = Math.max(1, Math.round(baseH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    dataUrl = canvas.toDataURL("image/jpeg", quality);

    if (dataUrl.length <= MAX_BASE64_CHARS) break;

    if (quality > MIN_QUALITY) {
      quality = Math.max(MIN_QUALITY, quality - 0.12);
    } else {
      scale *= 0.8;
    }
  }

  if (bitmap && typeof bitmap.close === "function") bitmap.close();

  if (dataUrl.length > MAX_BASE64_CHARS) {
    throw new Error("写真をこれ以上小さくできませんでした。別の写真でお試しください。");
  }

  return { dataUrl, width, height };
}
