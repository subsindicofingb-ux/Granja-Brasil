export type PaperCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function isPaper(red: number, green: number, blue: number) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  return min >= 150 && max - min <= 55;
}

export function findPaperLabelCrop(
  width: number,
  height: number,
  data: Uint8Array | Uint8ClampedArray,
  channels: number,
): PaperCrop | null {
  if (width < 20 || height < 20 || channels < 3) {
    return null;
  }

  const paper = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * channels;
      if (isPaper(data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0)) {
        paper[y * width + x] = 1;
      }
    }
  }

  const dilated = new Uint8Array(width * height);
  const radius = 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!paper[y * width + x]) {
        continue;
      }

      for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
        const nextY = y + offsetY;
        if (nextY < 0 || nextY >= height) {
          continue;
        }

        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const nextX = x + offsetX;
          if (nextX < 0 || nextX >= width) {
            continue;
          }

          dilated[nextY * width + nextX] = 1;
        }
      }
    }
  }

  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const total = width * height;
  let bestArea = 0;
  let best: PaperCrop | null = null;

  for (let start = 0; start < total; start += 1) {
    if (!dilated[start] || seen[start]) {
      continue;
    }

    let top = 0;
    stack[top] = start;
    top += 1;
    seen[start] = 1;

    let area = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;

    while (top > 0) {
      top -= 1;
      const current = stack[top] ?? 0;
      area += 1;
      const x = current % width;
      const y = (current - x) / width;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;

      const neighbors = [current - 1, current + 1, current - width, current + width];
      for (const next of neighbors) {
        if (next < 0 || next >= total || seen[next] || !dilated[next]) {
          continue;
        }
        if (next === current - 1 && x === 0) {
          continue;
        }
        if (next === current + 1 && x === width - 1) {
          continue;
        }

        seen[next] = 1;
        stack[top] = next;
        top += 1;
      }
    }

    if (area > bestArea) {
      bestArea = area;
      best = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
    }
  }

  if (!best || bestArea < total * 0.04) {
    return null;
  }

  if (best.width > width * 0.98 && best.height > height * 0.98) {
    return null;
  }

  const padX = Math.round(best.width * 0.03);
  const padY = Math.round(best.height * 0.03);
  const x = Math.max(0, best.x - padX);
  const y = Math.max(0, best.y - padY);
  const right = Math.min(width, best.x + best.width + padX);
  const bottom = Math.min(height, best.y + best.height + padY);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

export function scaleCrop(
  crop: PaperCrop,
  fromWidth: number,
  fromHeight: number,
  toWidth: number,
  toHeight: number,
): PaperCrop {
  const scaleX = toWidth / fromWidth;
  const scaleY = toHeight / fromHeight;
  const x = Math.max(0, Math.floor(crop.x * scaleX));
  const y = Math.max(0, Math.floor(crop.y * scaleY));
  const right = Math.min(toWidth, Math.ceil((crop.x + crop.width) * scaleX));
  const bottom = Math.min(toHeight, Math.ceil((crop.y + crop.height) * scaleY));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}
