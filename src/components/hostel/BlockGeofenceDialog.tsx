"use client";

import { useState } from "react";
import { LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PolygonMapPicker, type LatLng } from "@/components/shared/PolygonMapPicker";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { CampusLocation } from "@/lib/attendance/geofence";
import type { BlockSummary } from "@/lib/hostel/server";

type Shape = "none" | "circle" | "polygon";

export function BlockGeofenceDialog({
  block,
  onClose,
  onSaved,
}: {
  block: BlockSummary;
  onClose: () => void;
  onSaved: () => void;
}) {
  const g = block.geofence;
  const [shape, setShape] = useState<Shape>(g?.shape ?? "none");
  const [lat, setLat] = useState(g?.shape === "circle" ? String(g.latitude) : "");
  const [lng, setLng] = useState(g?.shape === "circle" ? String(g.longitude) : "");
  const [radius, setRadius] = useState(g?.shape === "circle" ? String(g.radiusMeters) : "100");
  const [points, setPoints] = useState<LatLng[]>(g?.shape === "polygon" ? g.points : []);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      toast({ title: "Location is not supported on this device.", variant: "destructive" });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setLocating(false);
        toast({ title: "Unable to get current location.", variant: "destructive" });
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  async function save() {
    let geofence: CampusLocation | null = null;
    if (shape === "circle") {
      const latitude = Number(lat);
      const longitude = Number(lng);
      const radiusMeters = Number(radius);
      if (!lat.trim() || !lng.trim() || Number.isNaN(latitude) || Number.isNaN(longitude) || !radiusMeters || radiusMeters <= 0) {
        toast({ title: "Enter valid latitude, longitude, and a positive radius.", variant: "destructive" });
        return;
      }
      geofence = { shape: "circle", latitude, longitude, radiusMeters };
    } else if (shape === "polygon") {
      if (points.length < 3) {
        toast({ title: "Click at least 3 points on the map to form a boundary.", variant: "destructive" });
        return;
      }
      geofence = { shape: "polygon", points };
    }

    setSaving(true);
    try {
      await api(`/api/hostel/blocks/${block.id}`, "PATCH", { geofence });
      toast({ title: "Hostel block location boundary saved." });
      onSaved();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Unable to save location boundary.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Location Boundary — {block.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Hostel students must be inside this boundary (and verify their phone fingerprint / screen lock) to mark daily hostel attendance.
          </p>
          <div className="space-y-1">
            <Label className="text-xs">Boundary Shape</Label>
            <select
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={shape}
              onChange={(e) => setShape(e.target.value as Shape)}
            >
              <option value="none">None (student self-marking disabled)</option>
              <option value="circle">Circle (center point + radius)</option>
              <option value="polygon">Polygon (draw boundary on map)</option>
            </select>
          </div>

          {shape === "circle" && (
            <div className="space-y-2">
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="outline" onClick={useCurrentLocation} disabled={locating}>
                  <LocateFixed className="h-3.5 w-3.5 mr-1.5" />
                  {locating ? "Getting location..." : "Use Current Location"}
                </Button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Latitude</Label>
                  <Input type="number" step="any" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="16.5660" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Longitude</Label>
                  <Input type="number" step="any" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="81.5220" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Radius (m)</Label>
                  <Input type="number" min={1} value={radius} onChange={(e) => setRadius(e.target.value)} placeholder="100" />
                </div>
              </div>
            </div>
          )}

          {shape === "polygon" && (
            <PolygonMapPicker
              points={points}
              onChange={setPoints}
              initialCenter={
                points[0] ?? (lat && lng ? { latitude: Number(lat), longitude: Number(lng) } : undefined)
              }
            />
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Saving..." : "Save Boundary"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
