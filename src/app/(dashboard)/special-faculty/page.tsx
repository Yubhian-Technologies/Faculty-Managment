"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CalendarDays, ClipboardCheck, Loader2, Trophy, Users } from "lucide-react";
import type { SpecialFacultyMember, SportsEnrollment, SportsEvent, SportsGame, SportsSession } from "@/types";

export default function SpecialFacultyDashboardPage() {
  const [loading, setLoading] = useState(true);
  const [coach, setCoach] = useState<SpecialFacultyMember | null>(null);
  const [games, setGames] = useState<SportsGame[]>([]);
  const [sessions, setSessions] = useState<SportsSession[]>([]);
  const [enrollments, setEnrollments] = useState<SportsEnrollment[]>([]);
  const [events, setEvents] = useState<SportsEvent[]>([]);
  const [todayRecord, setTodayRecord] = useState<{ checkIn?: string | null; checkOut?: string | null; status?: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
        const month = ist.getUTCMonth() + 1;
        const year = ist.getUTCFullYear();
        const todayKey = ist.toISOString().slice(0, 10);
        const [gRes, eRes, aRes] = await Promise.all([
          fetch("/api/college/sports/my-games"),
          fetch("/api/college/sports/events"),
          fetch(`/api/college/attendance?month=${month}&year=${year}`),
        ]);
        const [gJson, eJson, aJson] = await Promise.all([gRes.json(), eRes.json(), aRes.json()]);
        if (!active) return;
        setCoach(gJson.coach ?? null);
        setGames(gJson.games ?? []);
        setSessions(gJson.sessions ?? []);
        setEnrollments(gJson.enrollments ?? []);
        setEvents(eJson.events ?? []);
        const records = (aJson.records ?? []) as { dateKey?: string; checkIn?: string; checkOut?: string; status?: string }[];
        const hit = records.find((r) => r.dateKey === todayKey) ?? null;
        setTodayRecord(hit);
      } catch {
        /* handled visually */
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading Coach Dashboard...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Welcome{coach?.name ? `, ${coach.name}` : ""}
          </h1>
          <p className="text-sm text-slate-600">
            {coach?.departmentName ? `${coach.departmentName} · ` : ""}Manage your assigned games, practice sessions, cross-college student rosters, attendance, and events.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href="/special-faculty/attendance">
              <ClipboardCheck className="mr-1.5 h-4 w-4" /> My Check-In / Out
            </Link>
          </Button>
          <Button asChild>
            <Link href="/special-faculty/sports">
              <Trophy className="mr-1.5 h-4 w-4" /> Open Sports Workspace
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Assigned Games</CardDescription>
            <CardTitle className="flex items-center gap-2 text-2xl">
              <Trophy className="h-5 w-5 text-amber-600" />
              {games.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            {games.map((g) => g.name).join(", ") || "No games assigned yet"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active Sessions</CardDescription>
            <CardTitle className="flex items-center gap-2 text-2xl">
              <CalendarDays className="h-5 w-5 text-sky-600" />
              {sessions.filter((s) => s.isActive).length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">Morning / Evening & practice batches</CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Enrolled Students</CardDescription>
            <CardTitle className="flex items-center gap-2 text-2xl">
              <Users className="h-5 w-5 text-emerald-600" />
              {enrollments.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">Across participating colleges in your location</CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Events & Today Check-In</CardDescription>
            <CardTitle className="flex items-center gap-2 text-2xl">
              <ClipboardCheck className="h-5 w-5 text-violet-600" />
              {events.length} Events
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-600">
            Today:{" "}
            {todayRecord?.checkIn ? (
              <Badge variant="default">Checked In ({todayRecord.checkIn})</Badge>
            ) : (
              <Badge variant="secondary">Not Checked In</Badge>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
