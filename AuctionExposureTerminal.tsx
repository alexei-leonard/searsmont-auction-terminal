import React, { useState, useEffect, useMemo, useRef } from "react";
import { createClient } from "@supabase/supabase-js";
import {
  Shield,
  Database,
  Upload,
  Download,
  Search,
  FileSpreadsheet,
  X,
  BarChart3,
  Globe,
  RefreshCw,
} from "lucide-react";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        db: { schema: "auctions" },
      })
    : null;

// --- Self-Contained Albers Equal-Area Conic Projection (29.5°N, 45.5°N) ---
function projectAlbersUsa(lng, lat) {
  if (lng == null || lat == null || Number.isNaN(lng) || Number.isNaN(lat)) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const phi0 = toRad(37.5);
  const lambda0 = toRad(-96);
  const phi1 = toRad(29.5);
  const phi2 = toRad(45.5);

  if (lat > 51 && lng < -128) {
    const x = 115 + (lng + 154) * 2.1;
    const y = 475 - (lat - 61) * 3.2;
    return [x, y];
  }
  if (lat < 24 && lng < -150) {
    const x = 265 + (lng + 157.5) * 6.5;
    const y = 485 - (lat - 20.5) * 6.5;
    return [x, y];
  }

  const n = 0.5 * (Math.sin(phi1) + Math.sin(phi2));
  const c = Math.cos(phi1) ** 2 + 2 * n * Math.sin(phi1);
  const rho0 = Math.sqrt(c - 2 * n * Math.sin(phi0)) / n;

  const phi = toRad(lat);
  const lambda = toRad(lng);
  const inside = c - 2 * n * Math.sin(phi);
  if (inside < 0) return null;

  const rho = Math.sqrt(inside) / n;
  const theta = n * (lambda - lambda0);

  const scale = 1180;
  const x = 480 + scale * rho * Math.sin(theta);
  const y = 275 - scale * (rho0 - rho * Math.cos(theta));
  return [x, y];
}

// --- Derived Underwriting Helpers ---
const FREE_DOMAINS = new Set([
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "aol.com",
  "outlook.com",
  "icloud.com",
  "msn.com",
  "earthlink.net",
  "bellsouth.net",
  "charter.net",
  "att.net",
  "embarqmail.com",
  "windstream.net",
  "centurylink.net",
  "mindspring.com",
  "comcast.net",
  "verizon.net",
  "sbcglobal.net",
]);

function computeHygiene(website, sourceUrl) {
  const combined = `${website || ""} ${sourceUrl || ""}`.toLowerCase();
  if (
    ["hibid", "proxibid", "liveauctioneers", "ctbids", "bidspotter", "equipmentfacts"].some(
      (k) => combined.includes(k)
    )
  ) {
    return "Tier A: Structured Catalog";
  }
  if (website && !website.toLowerCase().includes("auctionzip.com")) {
    return "Tier B: Independent Web";
  }
  return "Tier C: Paper / Directory Only";
}

function extractCorpDomain(email) {
  if (!email || !email.includes("@")) return "";
  const domain = email.split("@").pop().toLowerCase().trim();
  return FREE_DOMAINS.has(domain) ? "" : domain;
}

function estimateAnnualPremium(row) {
  const bp = Number(row.buyer_premium_pct) || 0;
  const tag = row.hazard_specialty_tag || "";
  if (tag.includes("Fine Art") || bp >= 18) return 14500;
  if (tag.includes("Firearms")) return 13500;
  if (tag.includes("Real Estate")) return 12000;
  if (tag.includes("Yellow Iron")) return 11000;
  return 9500;
}

function normalizeRow(raw) {
  const bp =
    raw.buyer_premium_pct !== null &&
    raw.buyer_premium_pct !== undefined &&
    raw.buyer_premium_pct !== ""
      ? Number(raw.buyer_premium_pct)
      : null;

  const lat = raw.lat !== null && raw.lat !== "" ? Number(raw.lat) : null;
  const lng = raw.lng !== null && raw.lng !== "" ? Number(raw.lng) : null;

  const regStatus =
    raw.state_reg_status || raw.nc_license_status || "Unmatched";
  const licenseNum =
    raw.state_license_num || raw.nc_license_num || null;

  return {
    az_id: String(raw.az_id || ""),
    name: raw.name || "Unnamed Auction House",
    email: raw.email || "",
    phone: raw.phone || "",
    website: raw.website || "",
    address: raw.address || "",
    city: raw.city || "",
    state: (raw.state || "").toUpperCase().trim(),
    zip: String(raw.zip || ""),
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    source_url: raw.source_url || "",
    buyer_premium_pct: Number.isFinite(bp) ? bp : null,
    hazard_specialty_tag:
      raw.hazard_specialty_tag || "General Estate / Personal Property",
    fema_flood_zone: raw.fema_flood_zone || "Pending",
    sfha_high_risk: Boolean(raw.sfha_high_risk),
    state_reg_board: raw.state_reg_board || "",
    state_reg_status: regStatus,
    state_license_num: licenseNum,
    statutory_security: raw.statutory_security || "",
    renewal_window: raw.renewal_window || "",
    hygiene: computeHygiene(raw.website, raw.source_url),
    corp_domain: extractCorpDomain(raw.email),
    est_premium: estimateAnnualPremium({
      buyer_premium_pct: bp,
      hazard_specialty_tag: raw.hazard_specialty_tag,
    }),
  };
}

// --- Lightweight RFC-4180 CSV Parser for Offline Upload ---
function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (c === '"' && next === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || (c === "\r" && next === "\n")) {
        if (c === "\r") i++;
        row.push(field);
        if (row.some((cell) => cell.trim() !== "")) rows.push(row);
        row = [];
        field = "";
      } else {
        field += c;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((vals) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] !== undefined ? vals[idx].trim() : "";
    });
    return normalizeRow(obj);
  });
}

// --- Hexbin Grid Generator ---
function buildHexbins(items, radius = 14) {
  const dx = radius * Math.sqrt(3);
  const dy = radius * 1.5;
  const bins = new Map();

  items.forEach((item) => {
    const pt = projectAlbersUsa(item.lng, item.lat);
    if (!pt) return;
    const [px, py] = pt;
    const row = Math.round(py / dy);
    const col = Math.round((px - (row % 2 !== 0 ? dx / 2 : 0)) / dx);
    const cx = col * dx + (row % 2 !== 0 ? dx / 2 : 0);
    const cy = row * dy;
    const key = `${col}_${row}`;

    if (!bins.has(key)) {
      bins.set(key, {
        key,
        cx,
        cy,
        count: 0,
        weightedExposure: 0,
        premiumTotal: 0,
        verifiedCount: 0,
        sampleState: item.state,
        topHouse: item.name,
      });
    }
    const b = bins.get(key);
    b.count += 1;
    const bpWeight = item.buyer_premium_pct ? item.buyer_premium_pct / 12 : 1.0;
    b.weightedExposure += bpWeight;
    b.premiumTotal += item.est_premium;
    if (item.state_reg_status === "Active") b.verifiedCount += 1;
  });

  return Array.from(bins.values());
}

function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(" ");
}

export default function AuctionExposureTerminal() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dataSourceLabel, setDataSourceLabel] = useState("Connecting to Supabase...");
  const [errorMsg, setErrorMsg] = useState("");

  // Filters & View Controls
  const [activeTab, setActiveTab] = useState("spatial"); // "spatial" | "analytics" | "ledger"
  const [showMap, setShowMap] = useState(true);
  const [mapMode, setMapMode] = useState("hexbin"); // "hexbin" | "pins"
  const [hexMetric, setHexMetric] = useState("count"); // "count" | "weighted"
  const [stateFilter, setStateFilter] = useState("ALL");
  const [hazardFilter, setHazardFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [hygieneFilter, setHygieneFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedHouse, setSelectedHouse] = useState(null);
  const [hoveredHex, setHoveredHex] = useState(null);

  const fileInputRef = useRef(null);

  const loadFromSupabase = async () => {
    if (!supabase) {
      setErrorMsg("Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env");
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      let allRows = [];
      let from = 0;
      const pageSize = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("houses")
          .select("*")
          .order("az_id", { ascending: true })
          .range(from, from + pageSize - 1);

        if (error) throw error;
        if (!data || data.length === 0) break;
        allRows = allRows.concat(data);
        if (data.length < pageSize) break;
        from += pageSize;
      }
      setRecords(allRows.map(normalizeRow));
      setDataSourceLabel(`LIVE DB: auctions.houses (${allRows.length.toLocaleString()} rows)`);
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch auctions.houses");
      setDataSourceLabel("DB Connection Error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFromSupabase();
  }, []);

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const parsed = parseCsvText(String(ev.target?.result || ""));
      if (parsed.length > 0) {
        setRecords(parsed);
        setDataSourceLabel(`CSV OVERRIDE: ${file.name} (${parsed.length.toLocaleString()} rows)`);
        setErrorMsg("");
      }
    };
    reader.readAsText(file);
  };

  const availableStates = useMemo(() => {
    const counts = {};
    records.forEach((r) => {
      if (r.state) counts[r.state] = (counts[r.state] || 0) + 1;
    });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [records]);

  const availableHazards = useMemo(() => {
    const set = new Set(records.map((r) => r.hazard_specialty_tag).filter(Boolean));
    return Array.from(set).sort();
  }, [records]);

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return records.filter((r) => {
      if (stateFilter !== "ALL" && r.state !== stateFilter) return false;
      if (hazardFilter !== "ALL" && r.hazard_specialty_tag !== hazardFilter) return false;
      if (statusFilter !== "ALL" && r.state_reg_status !== statusFilter) return false;
      if (hygieneFilter !== "ALL" && r.hygiene !== hygieneFilter) return false;
      if (q) {
        const hay = `${r.name} ${r.city} ${r.state} ${r.email} ${r.az_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, stateFilter, hazardFilter, statusFilter, hygieneFilter, searchQuery]);

  const metrics = useMemo(() => {
    const total = filtered.length;
    let totalPremium = 0;
    let bpSum = 0;
    let bpCount = 0;
    let verifiedCount = 0;
    let personalEmailCount = 0;
    const domainCounts = {};

    filtered.forEach((r) => {
      totalPremium += r.est_premium;
      if (r.buyer_premium_pct !== null) {
        bpSum += r.buyer_premium_pct;
        bpCount += 1;
      }
      if (r.state_reg_status === "Active") verifiedCount += 1;
      if (r.email && !r.corp_domain) personalEmailCount += 1;
      if (r.corp_domain) {
        domainCounts[r.corp_domain] = (domainCounts[r.corp_domain] || 0) + 1;
      }
    });

    const multiBranchGroups = Object.entries(domainCounts)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1]);

    return {
      total,
      totalPremium,
      commissionPool: totalPremium * 0.125,
      avgBp: bpCount > 0 ? bpSum / bpCount : null,
      bpCount,
      verifiedCount,
      verifiedPct: total > 0 ? (verifiedCount / total) * 100 : 0,
      personalEmailPct: total > 0 ? (personalEmailCount / total) * 100 : 0,
      multiBranchGroups,
    };
  }, [filtered]);

  const hexbins = useMemo(() => buildHexbins(filtered, 13), [filtered]);
  const maxHexValue = useMemo(() => {
    if (hexbins.length === 0) return 1;
    return Math.max(
      ...hexbins.map((h) => (hexMetric === "count" ? h.count : h.weightedExposure)),
      1
    );
  }, [hexbins, hexMetric]);

  const stateBreakdown = useMemo(() => {
    const map = {};
    filtered.forEach((r) => {
      const st = r.state || "UNK";
      if (!map[st]) map[st] = { state: st, count: 0, premium: 0, active: 0 };
      map[st].count += 1;
      map[st].premium += r.est_premium;
      if (r.state_reg_status === "Active") map[st].active += 1;
    });
    const arr = Object.values(map).sort((a, b) => b.count - a.count);
    let cum = 0;
    return arr.map((item) => {
      cum += item.count;
      return {
        ...item,
        sharePct: filtered.length > 0 ? (item.count / filtered.length) * 100 : 0,
        cumPct: filtered.length > 0 ? (cum / filtered.length) * 100 : 0,
      };
    });
  }, [filtered]);

  const hazardBreakdown = useMemo(() => {
    const map = {};
    filtered.forEach((r) => {
      const tag = r.hazard_specialty_tag || "General Estate / Personal Property";
      if (!map[tag]) map[tag] = { tag, count: 0, premium: 0 };
      map[tag].count += 1;
      map[tag].premium += r.est_premium;
    });
    return Object.values(map).sort((a, b) => b.count - a.count);
  }, [filtered]);

  const exportFilteredCsv = () => {
    const cols = [
      "az_id",
      "name",
      "email",
      "phone",
      "city",
      "state",
      "zip",
      "buyer_premium_pct",
      "hazard_specialty_tag",
      "state_reg_board",
      "state_reg_status",
      "state_license_num",
      "statutory_security",
      "renewal_window",
      "hygiene",
      "est_premium",
    ];
    const lines = [
      cols.join(","),
      ...filtered.map((r) =>
        cols
          .map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `searsmont_auctions_${stateFilter.toLowerCase()}_${filtered.length}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-200 font-sans selection:bg-amber-500/30">
      {/* Top Institutional Header */}
      <header className="border-b border-slate-800/90 bg-[#0c111d] px-6 py-3.5">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              <Shield className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-mono uppercase tracking-[0.2em] text-amber-400">
                  Searsmont Risk
                </span>
                <span className="text-slate-700">|</span>
                <span className="text-xs font-mono text-slate-400">
                  SPECIALTY P&C EXPOSURE TERMINAL
                </span>
              </div>
              <h1 className="text-base font-semibold text-slate-100 tracking-tight">
                U.S. Commercial Auction & Bailee Underwriting Ledger
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono bg-slate-900 border border-slate-800 text-slate-300">
              <Database className="w-3.5 h-3.5 text-sky-400" />
              {dataSourceLabel}
            </span>
            <button
              onClick={loadFromSupabase}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-mono bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 transition"
              title="Reload from Supabase"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-amber-400" : ""}`} />
              Sync
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-mono bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 transition"
            >
              <Upload className="w-3.5 h-3.5 text-slate-400" />
              Load CSV
            </button>
            <button
              onClick={exportFilteredCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Export Slice ({filtered.length.toLocaleString()})
            </button>
          </div>
        </div>
      </header>

      {errorMsg && (
        <div className="bg-rose-950/60 border-b border-rose-800/70 px-6 py-2 text-xs font-mono text-rose-200">
          ALERT: {errorMsg}
        </div>
      )}

      {/* KPI Strip */}
      <section className="border-b border-slate-800/80 bg-[#0b101b] px-6 py-3">
        <div className="max-w-[1600px] mx-auto grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="bg-[#101624] border border-slate-800/90 rounded px-3.5 py-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Active Slice Accounts
            </div>
            <div className="text-xl font-mono font-semibold text-slate-100 mt-0.5 tabular-nums">
              {metrics.total.toLocaleString()}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              {metrics.personalEmailPct.toFixed(0)}% direct owner inbox
            </div>
          </div>

          <div className="bg-[#101624] border border-slate-800/90 rounded px-3.5 py-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Est. Addressable Premium
            </div>
            <div className="text-xl font-mono font-semibold text-amber-400 mt-0.5 tabular-nums">
              ${(metrics.totalPremium / 1_000_000).toFixed(2)}M
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              GL + Bailee + E&O + Inland Marine
            </div>
          </div>

          <div className="bg-[#101624] border border-slate-800/90 rounded px-3.5 py-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Est. Commission Pool (12.5%)
            </div>
            <div className="text-xl font-mono font-semibold text-slate-100 mt-0.5 tabular-nums">
              ${(metrics.commissionPool / 1_000_000).toFixed(2)}M
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              Blended retail / wholesale split
            </div>
          </div>

          <div className="bg-[#101624] border border-slate-800/90 rounded px-3.5 py-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Regulatory Verified
            </div>
            <div className="text-xl font-mono font-semibold text-sky-400 mt-0.5 tabular-nums">
              {metrics.verifiedCount.toLocaleString()}{" "}
              <span className="text-xs text-slate-400">
                ({metrics.verifiedPct.toFixed(1)}%)
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              Statutory board cross-matched
            </div>
          </div>

          <div className="bg-[#101624] border border-slate-800/90 rounded px-3.5 py-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Blended Buyer&apos;s Premium
            </div>
            <div className="text-xl font-mono font-semibold text-slate-100 mt-0.5 tabular-nums">
              {metrics.avgBp !== null ? `${metrics.avgBp.toFixed(1)}%` : "—"}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              {metrics.bpCount} published schedules
            </div>
          </div>
        </div>
      </section>

      {/* Filter & Navigation Bar */}
      <section className="border-b border-slate-800/80 bg-[#0d1320] px-6 py-2.5">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Tabs */}
          <div className="flex items-center gap-1 bg-[#090d16] p-1 rounded border border-slate-800">
            <button
              onClick={() => setActiveTab("spatial")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-mono transition ${
                activeTab === "spatial"
                  ? "bg-slate-800 text-amber-300 border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Exposure Map
            </button>
            <button
              onClick={() => setActiveTab("analytics")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-mono transition ${
                activeTab === "analytics"
                  ? "bg-slate-800 text-amber-300 border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Portfolio Stress-Test
            </button>
            <button
              onClick={() => setActiveTab("ledger")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-mono transition ${
                activeTab === "ledger"
                  ? "bg-slate-800 text-amber-300 border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Underwriting Ledger
            </button>
          </div>

          {/* Filter Dropdowns + Map Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search entity, city, email..."
                className="bg-[#090d16] border border-slate-800 rounded pl-8 pr-3 py-1 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/50 w-52"
              />
            </div>

            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="bg-[#090d16] border border-slate-800 rounded px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500/50"
            >
              <option value="ALL">State: All ({records.length})</option>
              {availableStates.map(([st, cnt]) => (
                <option key={st} value={st}>
                  {st} ({cnt})
                </option>
              ))}
            </select>

            <select
              value={hazardFilter}
              onChange={(e) => setHazardFilter(e.target.value)}
              className="bg-[#090d16] border border-slate-800 rounded px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500/50"
            >
              <option value="ALL">Exposure Class: All</option>
              {availableHazards.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-[#090d16] border border-slate-800 rounded px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500/50"
            >
              <option value="ALL">Reg Status: All</option>
              <option value="Active">Active License</option>
              <option value="Lapsed">Lapsed / Delinquent</option>
              <option value="Unmatched">Unmatched / Pending Sweep</option>
            </select>

            <select
              value={hygieneFilter}
              onChange={(e) => setHygieneFilter(e.target.value)}
              className="bg-[#090d16] border border-slate-800 rounded px-2.5 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500/50"
            >
              <option value="ALL">Digital Hygiene: All</option>
              <option value="Tier A: Structured Catalog">Tier A: Structured Catalog</option>
              <option value="Tier B: Independent Web">Tier B: Independent Web</option>
              <option value="Tier C: Paper / Directory Only">Tier C: Paper / Directory</option>
            </select>

            <button
              type="button"
              onClick={() => setShowMap((v) => !v)}
              className="px-2.5 py-1 rounded text-xs font-mono bg-[#090d16] hover:bg-slate-800 border border-slate-700 text-slate-200 transition"
            >
              {showMap ? "Hide Map" : "Show Map"}
            </button>
          </div>
        </div>
      </section>

      {/* Main Workspace */}
      <main className="max-w-[1600px] mx-auto px-6 py-5">
        {loading ? (
          <div className="h-[520px] flex flex-col items-center justify-center border border-slate-800 rounded bg-[#0c111d]">
            <RefreshCw className="w-7 h-7 text-amber-400 animate-spin mb-3" />
            <div className="text-xs font-mono text-slate-400">
              Querying auctions.houses via Supabase PostgREST...
            </div>
          </div>
        ) : activeTab === "spatial" ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {showMap && (
              <div className="lg:col-span-8 bg-[#0c111d] border border-slate-800 rounded p-4 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
                  <div>
                    <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                      Albers Equal-Area Conic Projection (29.5°N / 45.5°N)
                    </span>
                    <p className="text-[11px] font-mono text-slate-500">
                      Spatial accumulation & per-cell exposure concentration
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex bg-[#090d16] p-0.5 rounded border border-slate-800 text-[11px] font-mono">
                      <button
                        onClick={() => setMapMode("hexbin")}
                        className={`px-2.5 py-1 rounded ${
                          mapMode === "hexbin"
                            ? "bg-slate-800 text-amber-300"
                            : "text-slate-400"
                        }`}
                      >
                        Hexbin CAT Grid
                      </button>
                      <button
                        onClick={() => setMapMode("pins")}
                        className={`px-2.5 py-1 rounded ${
                          mapMode === "pins"
                            ? "bg-slate-800 text-amber-300"
                            : "text-slate-400"
                        }`}
                      >
                        Entity Pins
                      </button>
                    </div>

                    {mapMode === "hexbin" && (
                      <select
                        value={hexMetric}
                        onChange={(e) => setHexMetric(e.target.value)}
                        className="bg-[#090d16] border border-slate-800 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                      >
                        <option value="count">Metric: Account Density</option>
                        <option value="weighted">Metric: BP-Weighted Severity</option>
                      </select>
                    )}
                  </div>
                </div>

                <div className="relative flex-1 min-h-[470px] flex items-center justify-center bg-[#080b12] rounded mt-3 border border-slate-800/60 overflow-hidden">
                  <svg viewBox="60 40 840 480" className="w-full h-full max-h-[500px]">
                    {[120, 200, 280, 360, 440].map((y) => (
                      <line
                        key={`h-${y}`}
                        x1="60"
                        y1={y}
                        x2="900"
                        y2={y}
                        stroke="#141c2e"
                        strokeWidth="0.7"
                        strokeDasharray="3 3"
                      />
                    ))}
                    {[180, 320, 460, 600, 740].map((x) => (
                      <line
                        key={`v-${x}`}
                        x1={x}
                        y1="40"
                        x2={x}
                        y2="520"
                        stroke="#141c2e"
                        strokeWidth="0.7"
                        strokeDasharray="3 3"
                      />
                    ))}

                    {mapMode === "hexbin"
                      ? hexbins.map((h) => {
                          const val =
                            hexMetric === "count" ? h.count : h.weightedExposure;
                          const ratio = Math.min(val / maxHexValue, 1);
                          const fill =
                            ratio > 0.65
                              ? "rgba(225, 29, 72, 0.78)"
                              : ratio > 0.35
                              ? "rgba(217, 119, 6, 0.72)"
                              : ratio > 0.15
                              ? "rgba(180, 83, 9, 0.55)"
                              : "rgba(56, 189, 248, 0.32)";
                          return (
                            <polygon
                              key={h.key}
                              points={hexPoints(h.cx, h.cy, 12.2)}
                              fill={fill}
                              stroke="#090d16"
                              strokeWidth="1"
                              className="cursor-pointer transition-opacity hover:opacity-100"
                              onMouseEnter={() => setHoveredHex(h)}
                              onMouseLeave={() => setHoveredHex(null)}
                              onClick={() => {
                                if (h.sampleState) setStateFilter(h.sampleState);
                              }}
                            />
                          );
                        })
                      : filtered.slice(0, 2000).map((r) => {
                          const pt = projectAlbersUsa(r.lng, r.lat);
                          if (!pt) return null;
                          const isSelected = selectedHouse?.az_id === r.az_id;
                          const color =
                            r.state_reg_status === "Active"
                              ? "#38bdf8"
                              : r.state_reg_status === "Lapsed"
                              ? "#f43f5e"
                              : "#f59e0b";
                          return (
                            <circle
                              key={r.az_id}
                              cx={pt[0]}
                              cy={pt[1]}
                              r={isSelected ? 5 : 2.3}
                              fill={color}
                              fillOpacity={isSelected ? 1 : 0.75}
                              stroke={isSelected ? "#ffffff" : "none"}
                              strokeWidth={isSelected ? 1.5 : 0}
                              className="cursor-pointer"
                              onClick={() => setSelectedHouse(r)}
                            />
                          );
                        })}
                  </svg>

                  {hoveredHex && mapMode === "hexbin" && (
                    <div className="absolute bottom-3 left-3 bg-[#0c111d]/95 border border-slate-700 rounded px-3 py-2 text-xs font-mono shadow-lg">
                      <div className="text-amber-400 font-semibold">
                        CLUSTER ({hoveredHex.sampleState}) — {hoveredHex.count} Houses
                      </div>
                      <div className="text-slate-300 mt-0.5">
                        Est. Cell Premium: ${(hoveredHex.premiumTotal / 1000).toFixed(1)}k
                      </div>
                      <div className="text-slate-400 text-[11px]">
                        Anchor: {hoveredHex.topHouse} (Click to filter state)
                      </div>
                    </div>
                  )}

                  <div className="absolute bottom-3 right-3 bg-[#0c111d]/90 border border-slate-800 rounded px-3 py-1.5 text-[10px] font-mono text-slate-400 flex items-center gap-3">
                    {mapMode === "hexbin" ? (
                      <>
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-xs bg-sky-400/40 inline-block" /> Low
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-xs bg-amber-600/80 inline-block" /> Moderate
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-xs bg-rose-600/85 inline-block" /> Peak CAT Pocket
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-sky-400 inline-block" /> Verified Active
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Lapsed
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Unswept
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Right Panel: Selected Entity Dossier or Top Queue */}
            <div
              className={`${
                showMap ? "lg:col-span-4" : "lg:col-span-12"
              } bg-[#0c111d] border border-slate-800 rounded p-4 flex flex-col justify-between`}
            >
              {selectedHouse ? (
                <div>
                  <div className="flex items-start justify-between pb-3 border-b border-slate-800">
                    <div>
                      <span className="text-[10px] font-mono uppercase tracking-widest text-amber-400">
                        UNDERWRITING SUBMISSION DOSSIER
                      </span>
                      <h2 className="text-sm font-semibold text-slate-100 mt-0.5">
                        {selectedHouse.name}
                      </h2>
                      <p className="text-xs font-mono text-slate-400">
                        {selectedHouse.city}, {selectedHouse.state} {selectedHouse.zip}
                      </p>
                    </div>
                    <button
                      onClick={() => setSelectedHouse(null)}
                      className="p-1 text-slate-500 hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-3 mt-3 text-xs font-mono">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-[#090d16] border border-slate-800 rounded p-2.5">
                        <div className="text-[10px] text-slate-500">EST. ANNUAL PREMIUM</div>
                        <div className="text-sm font-semibold text-amber-400 mt-0.5">
                          ${selectedHouse.est_premium.toLocaleString()}
                        </div>
                      </div>
                      <div className="bg-[#090d16] border border-slate-800 rounded p-2.5">
                        <div className="text-[10px] text-slate-500">BUYER&apos;S PREMIUM</div>
                        <div className="text-sm font-semibold text-slate-100 mt-0.5">
                          {selectedHouse.buyer_premium_pct !== null
                            ? `${selectedHouse.buyer_premium_pct}%`
                            : "Unpublished"}
                        </div>
                      </div>
                    </div>

                    <div className="bg-[#090d16] border border-slate-800 rounded p-2.5 space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Exposure Class:</span>
                        <span className="text-slate-200 text-right">{selectedHouse.hazard_specialty_tag}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Regulatory Status:</span>
                        <span
                          className={`text-right ${
                            selectedHouse.state_reg_status === "Active"
                              ? "text-sky-400"
                              : selectedHouse.state_reg_status === "Lapsed"
                              ? "text-rose-400"
                              : "text-amber-400"
                          }`}
                        >
                          {selectedHouse.state_reg_status}
                          {selectedHouse.state_license_num
                            ? ` (#${selectedHouse.state_license_num})`
                            : ""}
                        </span>
                      </div>
                      {selectedHouse.state_reg_board && (
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Board:</span>
                          <span className="text-slate-300 text-right">{selectedHouse.state_reg_board}</span>
                        </div>
                      )}
                      {selectedHouse.renewal_window && (
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Renewal / Status:</span>
                          <span className="text-slate-300 text-right">{selectedHouse.renewal_window}</span>
                        </div>
                      )}
                      {selectedHouse.statutory_security && (
                        <div className="pt-1 border-t border-slate-800/80 text-[11px] text-slate-300 leading-snug">
                          {selectedHouse.statutory_security}
                        </div>
                      )}
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Digital Hygiene:</span>
                        <span className="text-slate-200 text-right">{selectedHouse.hygiene}</span>
                      </div>
                    </div>

                    <div className="bg-[#090d16] border border-slate-800 rounded p-2.5 space-y-1.5">
                      <div className="text-[10px] text-slate-500 uppercase">Principal Contact</div>
                      <div className="text-slate-200 break-all">
                        {selectedHouse.email || "No email on file"}
                      </div>
                      <div className="text-slate-300">
                        {selectedHouse.phone || "No phone on file"}
                      </div>
                      {selectedHouse.website && (
                        <a
                          href={
                            selectedHouse.website.startsWith("http")
                              ? selectedHouse.website
                              : `https://${selectedHouse.website}`
                          }
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-400 hover:underline block truncate"
                        >
                          {selectedHouse.website}
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col h-full">
                  <div className="pb-2.5 border-b border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-mono uppercase tracking-wider text-slate-300">
                      Priority Target Queue
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      Click any row to inspect
                    </span>
                  </div>
                  <div className="divide-y divide-slate-800/70 overflow-y-auto max-h-[460px] mt-1">
                    {filtered.slice(0, 35).map((r) => (
                      <button
                        key={r.az_id}
                        onClick={() => setSelectedHouse(r)}
                        className="w-full text-left py-2.5 px-2 hover:bg-slate-800/40 transition flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-200 truncate">
                            {r.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            {r.city}, {r.state} · {r.hazard_specialty_tag}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono">
                          <div className="text-xs text-amber-400">
                            ${(r.est_premium / 1000).toFixed(1)}k
                          </div>
                          <div
                            className={`text-[10px] ${
                              r.state_reg_status === "Active"
                                ? "text-sky-400"
                                : r.state_reg_status === "Lapsed"
                                ? "text-rose-400"
                                : "text-slate-500"
                            }`}
                          >
                            {r.state_reg_status}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "analytics" ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bg-[#0c111d] border border-slate-800 rounded p-4">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300 pb-2.5 border-b border-slate-800">
                Geographic Concentration (Top 12 States)
              </h3>
              <div className="space-y-2.5 mt-3">
                {stateBreakdown.slice(0, 12).map((s) => (
                  <div key={s.state} className="text-xs font-mono">
                    <div className="flex justify-between text-slate-300 mb-1">
                      <span>
                        {s.state} ({s.count})
                      </span>
                      <span className="text-slate-400">
                        {s.sharePct.toFixed(1)}% · Cum {s.cumPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-900 rounded overflow-hidden">
                      <div
                        className="h-full bg-amber-500/80"
                        style={{
                          width: `${Math.min(
                            (s.count / (stateBreakdown[0]?.count || 1)) * 100,
                            100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#0c111d] border border-slate-800 rounded p-4">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300 pb-2.5 border-b border-slate-800">
                Hazard Specialty & Coverage Mix
              </h3>
              <div className="space-y-3 mt-3">
                {hazardBreakdown.map((h) => (
                  <div
                    key={h.tag}
                    className="bg-[#090d16] border border-slate-800/90 rounded p-3 text-xs font-mono"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-slate-200 font-semibold">{h.tag}</span>
                      <span className="text-amber-400">
                        ${(h.premium / 1_000_000).toFixed(2)}M
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {h.count.toLocaleString()} accounts · Avg $
                      {Math.round(h.premium / Math.max(h.count, 1)).toLocaleString()}/yr
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#0c111d] border border-slate-800 rounded p-4">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300 pb-2.5 border-b border-slate-800">
                Multi-Branch / Shared Domain Clusters
              </h3>
              <p className="text-[11px] font-mono text-slate-500 mt-1.5">
                Entities sharing non-free corporate domains (schedule opportunities):
              </p>
              <div className="divide-y divide-slate-800/70 mt-2 max-h-[380px] overflow-y-auto">
                {metrics.multiBranchGroups.length === 0 ? (
                  <div className="text-xs font-mono text-slate-500 py-6 text-center">
                    No multi-location domain clusters in active filter slice.
                  </div>
                ) : (
                  metrics.multiBranchGroups.slice(0, 20).map(([dom, cnt]) => (
                    <div
                      key={dom}
                      className="py-2 flex items-center justify-between text-xs font-mono"
                    >
                      <span className="text-sky-400 truncate">{dom}</span>
                      <span className="text-slate-300 shrink-0 ml-2">
                        {cnt} locations
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#0c111d] border border-slate-800 rounded overflow-hidden">
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead className="bg-[#090d16] text-slate-400 sticky top-0 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Entity</th>
                    <th className="py-2.5 px-3">Location</th>
                    <th className="py-2.5 px-3">Exposure Class</th>
                    <th className="py-2.5 px-3">Reg Status</th>
                    <th className="py-2.5 px-3">BP %</th>
                    <th className="py-2.5 px-3">Hygiene</th>
                    <th className="py-2.5 px-3">Direct Email</th>
                    <th className="py-2.5 px-3 text-right">Est. Prem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filtered.slice(0, 250).map((r) => (
                    <tr
                      key={r.az_id}
                      onClick={() => {
                        setSelectedHouse(r);
                        setActiveTab("spatial");
                      }}
                      className="hover:bg-slate-800/40 cursor-pointer transition"
                    >
                      <td className="py-2 px-3 text-slate-100 font-sans font-medium">
                        {r.name}
                      </td>
                      <td className="py-2 px-3 text-slate-400">
                        {r.city}, {r.state}
                      </td>
                      <td className="py-2 px-3 text-slate-300">
                        {r.hazard_specialty_tag}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={
                            r.state_reg_status === "Active"
                              ? "text-sky-400"
                              : r.state_reg_status === "Lapsed"
                              ? "text-rose-400"
                              : "text-slate-500"
                          }
                        >
                          {r.state_reg_status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-300">
                        {r.buyer_premium_pct !== null ? `${r.buyer_premium_pct}%` : "—"}
                      </td>
                      <td className="py-2 px-3 text-slate-400">{r.hygiene}</td>
                      <td className="py-2 px-3 text-slate-300 truncate max-w-[200px]">
                        {r.email || "—"}
                      </td>
                      <td className="py-2 px-3 text-right text-amber-400">
                        ${r.est_premium.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {filtered.length > 250 && (
              <div className="bg-[#090d16] border-t border-slate-800 px-4 py-2 text-[11px] font-mono text-slate-500">
                Showing top 250 of {filtered.length.toLocaleString()} filtered rows — use Export Slice for full CSV.
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
