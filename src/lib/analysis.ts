import { getPaletteSync } from "colorthief";

const WHITE_THRESHOLD = 250;
const COLOR_CHANNEL_SPREAD_THRESHOLD = 34;

export type PageInkAnalysis = {
  colorCoverage: number;
  inkCoverage: number;
};

export function analyzePageInk(
  data: Uint8ClampedArray,
  width: number,
  height: number
): PageInkAnalysis {
  const pixelCount = width * height;
  if (pixelCount === 0 || data.length < pixelCount * 4) {
    return { colorCoverage: 0, inkCoverage: 0 };
  }

  let inkPixels = 0;
  for (let index = 0; index < pixelCount * 4; index += 4) {
    if (
      data[index] <= WHITE_THRESHOLD ||
      data[index + 1] <= WHITE_THRESHOLD ||
      data[index + 2] <= WHITE_THRESHOLD
    ) {
      inkPixels += 1;
    }
  }

  const inkCoverage = inkPixels / pixelCount;
  if (inkPixels === 0) return { colorCoverage: 0, inkCoverage: 0 };

  const palette = getPaletteSync(new ImageData(new Uint8ClampedArray(data), width, height), {
    colorCount: 20,
    quality: 4,
    ignoreWhite: true,
    whiteThreshold: WHITE_THRESHOLD,
  });
  const palettePopulation = palette?.reduce((total, color) => total + color.population, 0) ?? 0;
  const chromaticPopulation = palette?.reduce(
    (total, color) => {
      const { r, g, b } = color.rgb();
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      return total + (spread > COLOR_CHANNEL_SPREAD_THRESHOLD ? color.population : 0);
    },
    0
  ) ?? 0;

  return {
    colorCoverage:
      palettePopulation === 0 ? 0 : chromaticPopulation / palettePopulation,
    inkCoverage,
  };
}
