import "leaflet/dist/leaflet.css";
import { MapContainer, TileLayer, CircleMarker, Popup, useMapEvents } from "react-leaflet";
import MarkerClusterGroup from "react-leaflet-cluster";
import { useEffect, useRef, useState } from "react";
import { fetchIssues, API_ORIGIN, CATEGORIES, CATEGORY_COLORS, CATEGORY_LABELS, updateStatus, getAdminKey, setAdminKey } from "../api";

const STATUS_LABELS = {
  pending: "Awaiting review",
  verified: "Verified",
  resolved: "Resolved",
  rejected: "Rejected",
};

// Middle of the backend's GEOFENCE box (backend/config.js). Keep these in
// sync — the map now opens on the survey area itself instead of whichever
// report happens to be newest.
const SURVEY_CENTER = [19.1, 73.0];
const SURVEY_ZOOM = 12;

// The Google Maps pattern: after the user stops panning/zooming, refetch
// only the reports inside the visible bounds. Debounced so a fling across
// the map fires one request, not ten.
const VIEWPORT_DEBOUNCE_MS = 400;

function ViewportFetcher({ onMoveEnd }) {
  useMapEvents({
    moveend: (map) => onMoveEnd(map.getBounds()),
  });
  return null;
}

export default function MapView() {
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [adminKeyInput, setAdminKeyInput] = useState(getAdminKey());
  const [error, setError] = useState(null);
  const [loadingError, setLoadingError] = useState(null);
  const boundsRef = useRef(null);
  const debounceRef = useRef(null);

  async function load(bounds = boundsRef.current) {
    setLoading(true);
    setLoadingError(null);
    try {
      const params = {};
      if (filter) params.category = filter;
      if (statusFilter) params.status = statusFilter;
      if (bounds) {
        params.minLat = bounds.getSouth().toFixed(6);
        params.maxLat = bounds.getNorth().toFixed(6);
        params.minLng = bounds.getWest().toFixed(6);
        params.maxLng = bounds.getEast().toFixed(6);
      }
      const data = await fetchIssues(params);
      setIssues(data);
    } catch {
      setLoadingError("We couldn't load reports. Check the connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [filter, statusFilter]);

  // The map stays mounted now (no remount per fetch — that reset the view on
  // every load), so pans/zooms survive refetches and clusters re-split live.
  function handleMoveEnd(bounds) {
    boundsRef.current = bounds;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => load(bounds), VIEWPORT_DEBOUNCE_MS);
  }

  async function handleStatusChange(id, status) {
    setError(null);
    try {
      await updateStatus(id, status);
      load();
    } catch (err) {
      setError(
        err.response?.status === 401
          ? "Admin key is wrong or not set — enter it below to change statuses."
          : "Status update failed."
      );
    }
  }

  function saveAdminKey() {
    setAdminKey(adminKeyInput.trim());
  }

  return (
    <div>
      {loadingError && (
        <div className="status-banner error">
          {loadingError}{" "}
          <button type="button" className="secondary" onClick={load}>Retry</button>
        </div>
      )}

      <div className="form-group">
        <label>Admin key (only needed to verify/resolve/reject reports)</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="password"
            value={adminKeyInput}
            onChange={(e) => setAdminKeyInput(e.target.value)}
            placeholder="Enter admin key"
          />
          <button type="button" className="secondary" onClick={saveAdminKey}>Save</button>
        </div>
      </div>

      {error && <div className="status-banner error">{error}</div>}

      <div className="map-toolbar">
        <div className="form-group">
          <label>Filter by category</label>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label>Filter by status</label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="verified">Verified</option>
            <option value="resolved">Resolved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      <div className="map-page" style={{ position: "relative" }}>
        <MapContainer center={SURVEY_CENTER} zoom={SURVEY_ZOOM} style={{ height: "100%", width: "100%" }}>
          <TileLayer
            attribution='&copy; OpenStreetMap contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <ViewportFetcher onMoveEnd={handleMoveEnd} />
          <MarkerClusterGroup chunkedLoading showCoverageOnHover={false}>
            {issues.map((issue) => (
              <CircleMarker
                key={issue.id}
                center={[issue.lat, issue.lng]}
                radius={9}
                pathOptions={{
                  color: issue.flagged ? "#000" : CATEGORY_COLORS[issue.category] || "#666",
                  weight: issue.flagged ? 3 : 1,
                  fillColor: CATEGORY_COLORS[issue.category] || "#666",
                  fillOpacity: 0.8,
                }}
              >
                <Popup>
                  <strong>{CATEGORY_LABELS[issue.category] || issue.category}</strong>
                  <span className={`status-badge status-${issue.status}`}>{STATUS_LABELS[issue.status] || issue.status}</span>
                  <div className={`severity-chip severity-${issue.severity || "medium"}`}>
                    {issue.severity || "medium"} priority
                  </div>
                  {issue.confirmations > 1 && (
                    <span> · confirmed by {issue.confirmations} reports</span>
                  )}
                  {issue.flagged ? (
                    <div style={{ color: "#c0392b", marginTop: 4 }}>
                      ⚠ Flagged for review: {issue.flag_reason}
                    </div>
                  ) : null}
                  <br />
                  {issue.description}
                  {issue.photo_filename && (
                    <>
                      <br />
                      <img src={`${API_ORIGIN}/uploads/${issue.photo_filename}`} alt="" style={{ maxWidth: 180, marginTop: 6 }} />
                    </>
                  )}
                  <br />
                  <select
                    className="status-select"
                    value={issue.status}
                    onChange={(e) => handleStatusChange(issue.id, e.target.value)}
                    style={{ marginTop: 6 }}
                  >
                    <option value="pending">pending</option>
                    <option value="verified">verified</option>
                    <option value="resolved">resolved</option>
                    <option value="rejected">rejected</option>
                  </select>
                </Popup>
              </CircleMarker>
            ))}
          </MarkerClusterGroup>
        </MapContainer>
        {loading && (
          <div
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              zIndex: 1000,
              background: "rgba(255,255,255,0.92)",
              border: "1px solid #ccc",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 13,
              color: "#333",
            }}
          >
            Updating…
          </div>
        )}
      </div>
      {!loading && issues.length === 0 && (
        <p style={{ color: "#666", marginTop: 12 }}>
          No issues in this map area yet — pan the map or submit one from the "Report" tab.
        </p>
      )}
      <div className="map-legend">
        {CATEGORIES.map(({ value, label }) => (
          <span key={value}><i style={{ backgroundColor: CATEGORY_COLORS[value] }} />{label}</span>
        ))}
      </div>
    </div>
  );
}
