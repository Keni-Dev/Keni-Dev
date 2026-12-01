#!/usr/bin/env node
/**
 * Zero-dependency GitHub Profile Observatory Telemetry Updater
 * Fetches live stats for Keni-Dev via GitHub GraphQL (or public REST fallback)
 * and regenerates assets/telemetry-dark.svg & assets/telemetry-light.svg.
 */
import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "Keni-Dev";
const TOKEN = process.env.GITHUB_TOKEN || "";

const PALETTE_DARK = ["#7AA2FF", "#D4AF6A", "#A78BFA", "#64D2FF", "#9DA3B2"];
const PALETTE_LIGHT = ["#1D4ED8", "#8C6D2E", "#7053BC", "#0284C7", "#5A5C55"];

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtNum(n) {
  if (typeof n !== "number" || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US");
}

async function fetchStats() {
  if (TOKEN) {
    const query = `
      query($login: String!) {
        user(login: $login) {
          repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
            totalCount
            nodes {
              stargazerCount
              languages(first: 8, orderBy: { field: SIZE, direction: DESC }) {
                edges {
                  size
                  node { name }
                }
              }
            }
          }
          contributionsCollection {
            contributionCalendar {
              totalContributions
            }
          }
        }
      }
    `;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `bearer ${TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "keni-dev-observatory",
      },
      body: JSON.stringify({ query, variables: { login: USERNAME } }),
    });
    if (res.ok) {
      const json = await res.json();
      const user = json?.data?.user;
      if (user) {
        const repos = user.repositories.nodes || [];
        const stars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);
        const langMap = new Map();
        for (const r of repos) {
          for (const edge of r.languages?.edges || []) {
            const name = edge.node?.name;
            if (!name) continue;
            langMap.set(name, (langMap.get(name) || 0) + (edge.size || 0));
          }
        }
        const totalBytes = Array.from(langMap.values()).reduce((a, b) => a + b, 0) || 1;
        const topLangs = Array.from(langMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([name, size]) => ({ name, pct: Math.max(1, Math.round((size / totalBytes) * 100)) }));
        return {
          publicRepos: user.repositories.totalCount ?? repos.length,
          stars,
          contributions: user.contributionsCollection?.contributionCalendar?.totalContributions ?? null,
          topLangs,
        };
      }
    }
  }

  // Fallback to public REST API (works without token)
  const headers = { "User-Agent": "keni-dev-observatory" };
  const [userRes, reposRes] = await Promise.all([
    fetch(`https://api.github.com/users/${USERNAME}`, { headers }),
    fetch(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner`, { headers }),
  ]);
  const user = userRes.ok ? await userRes.json() : {};
  const repos = reposRes.ok ? await reposRes.json() : [];
  const ownRepos = Array.isArray(repos) ? repos.filter((r) => !r.fork) : [];
  const stars = ownRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);
  const counts = new Map();
  for (const r of ownRepos) {
    if (r.language) counts.set(r.language, (counts.get(r.language) || 0) + 1);
  }
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0) || 1;
  const topLangs = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, c]) => ({ name, pct: Math.max(1, Math.round((c / total) * 100)) }));

  return {
    publicRepos: user.public_repos ?? ownRepos.length,
    stars,
    contributions: null,
    topLangs: topLangs.length
      ? topLangs
      : [
          { name: "TypeScript", pct: 48 },
          { name: "Python", pct: 28 },
          { name: "Swift", pct: 12 },
          { name: "SQL / GLSL", pct: 12 },
        ],
  };
}

function renderSvg(stats, mode) {
  const isDark = mode === "dark";
  const palette = isDark ? PALETTE_DARK : PALETTE_LIGHT;
  const bg = isDark ? "#0B0E15" : "#F3F1EA";
  const border = isDark ? "rgba(244,243,238,0.14)" : "rgba(21,22,20,0.14)";
  const ink = isDark ? "#F4F3EE" : "#151614";
  const muted = isDark ? "#9DA3B2" : "#545650";
  const accent = isDark ? "#9EC0FF" : "#1D4ED8";
  const track = isDark ? "rgba(244,243,238,0.08)" : "rgba(21,22,20,0.08)";
  const dateStr = new Date().toISOString().slice(0, 10);

  const barX = 470;
  const barW = 402;
  const sumPct = stats.topLangs.reduce((s, l) => s + l.pct, 0) || 100;
  let cursor = barX;
  const segments = stats.topLangs.map((lang, i) => {
    const w = i === stats.topLangs.length - 1 ? Math.max(8, barX + barW - cursor) : Math.max(14, Math.round((lang.pct / sumPct) * barW));
    const seg = { ...lang, x: cursor, w, color: palette[i % palette.length] };
    cursor += w;
    return seg;
  });

  const metric3Label = stats.contributions !== null ? "ANNUAL COMMITS" : "SHIPPED SYSTEMS";
  const metric3Value = stats.contributions !== null ? fmtNum(stats.contributions) : "06";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 124" width="900" height="124" role="img" aria-label="GitHub Observatory Telemetry (${mode})">
  <defs>
    <clipPath id="barClip-${mode}">
      <rect x="${barX}" y="54" width="${barW}" height="9" rx="4.5" />
    </clipPath>
  </defs>
  <style><![CDATA[
    .sans { font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  ]]></style>

  <rect x="0.5" y="0.5" width="899" height="123" rx="14" fill="${bg}" stroke="${border}" />

  <!-- Left Telemetry Metrics -->
  <text x="26" y="29" class="mono" font-size="9.5" font-weight="600" letter-spacing="1.6" fill="${accent}">GITHUB TELEMETRY · ${esc(USERNAME.toUpperCase())}</text>
  <text x="872" y="29" text-anchor="end" class="mono" font-size="9.5" fill="${muted}">AUTO-SYNCED ${dateStr}</text>

  <line x1="26" y1="40" x2="872" y2="40" stroke="${border}" stroke-width="0.9" />

  <g>
    <text x="26" y="84" class="sans" font-size="30" font-weight="700" letter-spacing="-0.8" fill="${ink}">${esc(metric3Value)}</text>
    <text x="26" y="104" class="mono" font-size="9.5" letter-spacing="1.1" fill="${muted}">${metric3Label}</text>
  </g>

  <line x1="168" y1="54" x2="168" y2="104" stroke="${border}" stroke-width="0.9" />

  <g>
    <text x="190" y="84" class="sans" font-size="30" font-weight="700" letter-spacing="-0.8" fill="${ink}">${esc(fmtNum(stats.publicRepos))}</text>
    <text x="190" y="104" class="mono" font-size="9.5" letter-spacing="1.1" fill="${muted}">PUBLIC REPOS</text>
  </g>

  <line x1="316" y1="54" x2="316" y2="104" stroke="${border}" stroke-width="0.9" />

  <g>
    <text x="338" y="84" class="sans" font-size="30" font-weight="700" letter-spacing="-0.8" fill="${ink}">${esc(fmtNum(stats.stars))}</text>
    <text x="338" y="104" class="mono" font-size="9.5" letter-spacing="1.1" fill="${muted}">STARS EARNED</text>
  </g>

  <line x1="444" y1="54" x2="444" y2="104" stroke="${border}" stroke-width="0.9" />

  <!-- Right Language Spectrum -->
  <rect x="${barX}" y="54" width="${barW}" height="9" rx="4.5" fill="${track}" />
  <g clip-path="url(#barClip-${mode})">
    ${segments.map((s) => `<rect x="${s.x}" y="54" width="${s.w}" height="9" fill="${s.color}" />`).join("\n    ")}
  </g>

  <g>
    ${segments
      .map((s, idx) => {
        const lx = barX + idx * 102;
        return `<circle cx="${lx + 4}" cy="84" r="3.5" fill="${s.color}" />
    <text x="${lx + 13}" y="87.5" class="sans" font-size="11.5" font-weight="600" fill="${ink}">${esc(s.name)}</text>
    <text x="${lx + 13}" y="103" class="mono" font-size="9.5" fill="${muted}">${s.pct}%</text>`;
      })
      .join("\n    ")}
  </g>
</svg>
`;
}

async function main() {
  const stats = await fetchStats();
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  fs.writeFileSync(path.join(root, "assets/telemetry-dark.svg"), renderSvg(stats, "dark"), "utf8");
  fs.writeFileSync(path.join(root, "assets/telemetry-light.svg"), renderSvg(stats, "light"), "utf8");
  console.log("Updated Observatory telemetry SVGs:", stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
