import { ImageResponse } from "next/og";
import { SITE_NAME } from "@/lib/site";

/**
 * The link-preview card (Open Graph) for every page: 1200x630, drawn entirely with CSS and SVG so
 * it renders instantly and can't fail on an external image fetch. Next attaches it to the page
 * metadata automatically.
 *
 * Safe zone: the wordmark, title and tagline sit in the middle 630px (a square center-crop, as
 * some messaging apps use for their small thumbnails, still shows all of it). Only decoration
 * lives near the left and right edges.
 */
export const alt = "Tabletopd: track, rate & share your board games";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const EMERALD = "#00E054";
const AMBER = "#FF8000";
const MUTED = "#A9B8C8";

function Star({ filled = true, px = 26 }: { filled?: boolean; px?: number }) {
  return (
    <svg width={px} height={px} viewBox="0 0 24 24">
      <path
        d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"
        fill={filled ? EMERALD : "#2C3440"}
      />
    </svg>
  );
}

/** A stylized game box: gradient face, a few "art" shapes, and a star rating along the bottom. */
function Box({
  style,
  from,
  to,
  stars,
  shape,
}: {
  style: React.CSSProperties;
  from: string;
  to: string;
  stars: number;
  shape: "circle" | "diamond" | "bars";
}) {
  return (
    <div
      style={{
        position: "absolute",
        width: 176,
        height: 236,
        borderRadius: 20,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 18,
        background: `linear-gradient(150deg, ${from}, ${to})`,
        border: "2px solid rgba(255,255,255,0.12)",
        boxShadow: "0 10px 14px rgba(0,0,0,0.45)",
        ...style,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", width: 70, height: 10, borderRadius: 5, background: "rgba(255,255,255,0.55)" }} />
        <div style={{ display: "flex", width: 44, height: 10, borderRadius: 5, background: "rgba(255,255,255,0.28)" }} />
      </div>

      <div style={{ display: "flex", justifyContent: "center" }}>
        {shape === "circle" && (
          <div style={{ display: "flex", width: 76, height: 76, borderRadius: 38, background: "rgba(255,255,255,0.22)" }} />
        )}
        {shape === "diamond" && (
          <div
            style={{
              display: "flex",
              width: 62,
              height: 62,
              borderRadius: 10,
              background: "rgba(255,255,255,0.22)",
              transform: "rotate(45deg)",
            }}
          />
        )}
        {shape === "bars" && (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
            {[34, 58, 44, 70].map((h, i) => (
              <div key={i} style={{ display: "flex", width: 14, height: h, borderRadius: 7, background: "rgba(255,255,255,0.24)" }} />
            ))}
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 3 }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Star key={i} filled={i < stars} px={24} />
        ))}
      </div>
    </div>
  );
}

function Pill({ label, color }: { label: string; color: string }) {
  return (
    <div
      style={{
        display: "flex",
        padding: "10px 24px",
        borderRadius: 999,
        border: `2px solid ${color}`,
        color,
        fontSize: 24,
        letterSpacing: 3,
      }}
    >
      {label}
    </div>
  );
}

export default function OpenGraphImage() {
  // The bundled font has a single (regular) weight, so "bold" text is built up with a hairline
  // text-shadow in the same color instead of relying on a heavier font file.
  const faux = (color: string, r = 2.2) => {
    const pts: string[] = [];
    for (const radius of [r, r / 2]) {
      for (let a = 0; a < 360; a += 30) {
        const x = (Math.cos((a * Math.PI) / 180) * radius).toFixed(2);
        const y = (Math.sin((a * Math.PI) / 180) * radius).toFixed(2);
        pts.push(`${x}px ${y}px 0 ${color}`);
      }
    }
    return pts.join(", ");
  };

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: "linear-gradient(180deg, #14181C 0%, #1E252D 100%)",
          fontFamily: "sans-serif",
        }}
      >
        {/* Accent glows */}
        <div
          style={{
            position: "absolute",
            left: -160,
            top: -200,
            width: 760,
            height: 760,
            display: "flex",
            background: "radial-gradient(circle, rgba(0,224,84,0.20) 0%, rgba(0,224,84,0) 65%)",
          }}
        />
        <div
          style={{
            position: "absolute",
            right: -180,
            bottom: -260,
            width: 820,
            height: 820,
            display: "flex",
            background: "radial-gradient(circle, rgba(255,128,0,0.16) 0%, rgba(255,128,0,0) 65%)",
          }}
        />

        {/* Left edge: tilted game boxes */}
        <Box style={{ left: 36, top: 62, transform: "rotate(-9deg)" }} from="#2F6B4F" to="#10241B" stars={5} shape="circle" />
        <Box style={{ left: 92, top: 330, transform: "rotate(6deg)" }} from="#6B3F8C" to="#1F1230" stars={4} shape="diamond" />

        {/* Right edge: more boxes plus a rating badge */}
        <Box style={{ right: 40, top: 70, transform: "rotate(8deg)" }} from="#8A5A1F" to="#2A1A08" stars={5} shape="bars" />
        <Box style={{ right: 96, top: 340, transform: "rotate(-7deg)" }} from="#1F5C8C" to="#0B1E31" stars={4} shape="circle" />
        <div
          style={{
            position: "absolute",
            right: 210,
            top: 40,
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 20px",
            borderRadius: 999,
            background: "rgba(0,0,0,0.65)",
            color: EMERALD,
            fontSize: 32,
            border: "2px solid rgba(0,224,84,0.4)",
          }}
        >
          <Star px={28} />
          <div style={{ display: "flex" }}>4.5</div>
        </div>

        {/* Center column (safe zone) */}
        <div
          style={{
            position: "absolute",
            left: 285,
            top: 0,
            width: 630,
            height: 630,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Logo mark: a die */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 108,
              height: 108,
              borderRadius: 30,
              background: EMERALD,
              boxShadow: "0 8px 16px rgba(0,224,84,0.22)",
            }}
          >
            <svg width="64" height="64" viewBox="0 0 64 64">
              <rect x="6" y="6" width="52" height="52" rx="12" fill="none" stroke="#14181C" strokeWidth="6" />
              <circle cx="22" cy="22" r="5" fill="#14181C" />
              <circle cx="42" cy="22" r="5" fill="#14181C" />
              <circle cx="32" cy="32" r="5" fill="#14181C" />
              <circle cx="22" cy="42" r="5" fill="#14181C" />
              <circle cx="42" cy="42" r="5" fill="#14181C" />
            </svg>
          </div>

          <div
            style={{
              display: "flex",
              marginTop: 30,
              fontSize: 112,
              color: "#FFFFFF",
              letterSpacing: -2,
              textShadow: faux("#FFFFFF"),
            }}
          >
            {SITE_NAME}
          </div>

          <div style={{ display: "flex", width: 96, height: 6, borderRadius: 3, background: EMERALD, marginTop: 14 }} />

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 26 }}>
            <div style={{ display: "flex", fontSize: 44, color: MUTED }}>Track, rate &amp; share</div>
            <div style={{ display: "flex", fontSize: 44, color: MUTED, marginTop: 6 }}>your board games.</div>
          </div>

          <div style={{ display: "flex", gap: 14, marginTop: 34 }}>
            <Pill label="OWNED" color={EMERALD} />
            <Pill label="WISHLIST" color={AMBER} />
            <Pill label="RATED" color={MUTED} />
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
