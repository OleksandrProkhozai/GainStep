import { ImageResponse } from "next/og";
import { loadShareFonts } from "@/components/history/share-card";

/**
 * OG-картинка застосунку (головна, логін і решта сторінок її успадковують).
 * Без Request-time API — генерується один раз під час збірки. Шрифти — ті
 * самі локальні файли, що й у картці "Поділитися" (без зовнішніх запитів).
 */
export const alt = "GainStep — track every lift, progress automatically";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Стовпчики "прогресу" праворуч — висоти у відсотках. */
const BARS = [34, 42, 40, 55, 62, 60, 78, 92];

export default async function Image() {
  const fonts = await loadShareFonts();
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 88px",
          background: "#0E0F11",
          color: "#F4F5F6",
          fontFamily: "Inter",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 620 }}>
          <div style={{ display: "flex", fontFamily: "Manrope", fontSize: 84, fontWeight: 800, letterSpacing: -3 }}>
            Gain<span style={{ color: "#C6F432" }}>Step</span>
          </div>
          <div style={{ marginTop: 20, fontSize: 38, fontWeight: 700, lineHeight: 1.25 }}>
            Track every lift. Progress automatically.
          </div>
          <div style={{ marginTop: 18, fontSize: 26, fontWeight: 500, color: "#8B8F98", lineHeight: 1.4 }}>
            Smart weight suggestions, personal records and progress charts — even offline.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 14, height: 360 }}>
          {BARS.map((h, i) => (
            <div
              key={i}
              style={{
                width: 34,
                height: `${h}%`,
                borderRadius: 10,
                background: "#C6F432",
                opacity: i === BARS.length - 1 ? 1 : 0.35 + i * 0.07,
              }}
            />
          ))}
        </div>
      </div>
    ),
    { ...size, fonts: [...fonts] },
  );
}
