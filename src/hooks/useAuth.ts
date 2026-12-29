"use client";

import { useEffect } from "react";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { getUserById } from "@/lib/firestore/users";
import { useAuthStore } from "@/store/authStore";
import { endSessionNow } from "@/hooks/useSessionRevocationWatch";
import type { FMSUser, UserRole } from "@/types";
import { LOCATION_SCOPED_ROLES, ROLE_SCOPE } from "@/types";

export function useAuth() {
  const { user, isLoading, setUser, setLoading, setFirebaseToken, logout } =
    useAuthStore();

  useEffect(() => {
    // onIdTokenChanged (not onAuthStateChanged) - it also re-fires whenever
    // the Firebase SDK silently refreshes the ID token in the background
    // (roughly hourly), which is what lets the block below keep the
    // server-side fms-session cookie's embedded expiry current for as long
    // as the client stays signed in.
    const unsub = onIdTokenChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        // With no internet, an app reopened from the home screen may not get its Firebase sign-in back right away.
        // Keep the person stored on this phone (Mark Attendance works offline; nothing reaches the server until
        // the connection - and with it a real sign-in - is back). A real sign-out clears the stored person first.
        if (typeof navigator !== "undefined" && navigator.onLine === false && useAuthStore.getState().user) {
          setLoading(false);
          return;
        }
        logout();
        return;
      }

      // No internet (e.g. Mark Attendance opened in a classroom with no signal): keep the person already signed in
      // on this phone instead of signing them out because the server can't be reached. Only the SAME login that is
      // stored here; everything else waits for the connection.
      const keepOffline = (): boolean => {
        const stored = useAuthStore.getState().user;
        if (!stored || stored.uid !== firebaseUser.uid) return false;
        setLoading(false);
        return true;
      };
      if (typeof navigator !== "undefined" && navigator.onLine === false && keepOffline()) return;

      try {
        const token = await firebaseUser.getIdToken();
        setFirebaseToken(token);

        const idTokenResult = await firebaseUser.getIdTokenResult();
        let role = idTokenResult.claims.role as string | undefined;
        let collegeId = idTokenResult.claims.collegeId as string | undefined;
        let locationId = idTokenResult.claims.locationId as string | undefined;
        let serverProfile: FMSUser | null = null;
        let serverName: string | undefined;
        let serverEmail: string | undefined;
        // True underlying role from /api/auth/session's own realRole (only
        // ever differs from `role` for COLLEGE_ADMIN or DIRECTOR) - see
        // FMSUser.realRole.
        let serverRealRole: string | undefined;
        // Every role this login can act as (its own + any seats held) - see
        // FMSUser.roles. Always comes from /api/auth/session so a seat handed
        // over since the last visit shows up on the next page load.
        let serverRoles: UserRole[] | undefined;
        // True only for a RESIGNED/RETIRED faculty member whose college has read-only
        // faculty access on (see FMSUser.readOnlyAccess) - from /api/auth/session.
        let serverReadOnly = false;
        // Departments of an HOD seat handed over for someone's leave (live today).
        let serverDelegatedDepartments: string[] = [];
        // Whether the server actually answered - if it did not, we do not know, and must not claim "not read-only".
        let sessionAnswered = false;

        // Users created via REST API have no JWT custom claims.
        // Call session API (uses Admin SDK, bypasses Firestore rules) to resolve role.
        if (!role) {
          try {
            const res = await fetch("/api/auth/session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token }),
            });
            // Signed out everywhere (api/auth/session answers 401 SESSION_REVOKED): end this browser's session too.
            if (res.status === 401 && (await res.clone().json().catch(() => ({})) as { code?: string }).code === "SESSION_REVOKED") {
              await endSessionNow("Your login details were changed - sign in again.");
              return;
            }
            if (res.ok) {
              const data = await res.json() as {
                role?: string; realRole?: string; roles?: string[]; delegatedDepartments?: string[]; collegeId?: string; locationId?: string;
                name?: string; email?: string; profile?: FMSUser; readOnlyAccess?: boolean;
              };
              role = data.role && data.role !== "UNKNOWN" ? data.role : undefined;
              collegeId = data.collegeId;
              locationId = data.locationId;
              serverName = data.name;
              serverEmail = data.email;
              serverProfile = data.profile ?? null;
              serverRealRole = data.realRole;
              serverRoles = data.roles as UserRole[] | undefined;
              serverReadOnly = data.readOnlyAccess === true;
              serverDelegatedDepartments = data.delegatedDepartments ?? [];
              sessionAnswered = true;
            }
          } catch { /* non-fatal */ }
        } else {
          // Role already resolved from JWT claims, so the fast path below
          // never touches /api/auth/session - but that route is also what
          // (re)sets the httpOnly fms-session cookie, and that cookie's
          // embedded `exp` is the Firebase ID token's own ~1h expiry, not a
          // fixed 24h one. Without this, the cookie goes stale ~1h after
          // login and every server route starts 401ing while the client
          // still looks signed in. Fire-and-forget: just refreshes the
          // cookie - and returns the roles this login can act as right now.
          try {
            const res = await fetch("/api/auth/session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token }),
            });
            // Signed out everywhere (api/auth/session answers 401 SESSION_REVOKED): end this browser's session too.
            if (res.status === 401 && (await res.clone().json().catch(() => ({})) as { code?: string }).code === "SESSION_REVOKED") {
              await endSessionNow("Your login details were changed - sign in again.");
              return;
            }
            if (res.ok) {
              const data = await res.json() as { roles?: string[]; realRole?: string; delegatedDepartments?: string[]; readOnlyAccess?: boolean };
              serverRoles = data.roles as UserRole[] | undefined;
              serverDelegatedDepartments = data.delegatedDepartments ?? [];
              serverRealRole = data.realRole;
              serverReadOnly = data.readOnlyAccess === true;
              sessionAnswered = true;
            }
          } catch { /* non-fatal - falls back to the primary role only */ }
        }

        if (role === "SUPER_ADMIN") {
          setUser({
            uid: firebaseUser.uid,
            collegeId: "",
            name: serverName ?? firebaseUser.displayName ?? "Super Admin",
            email: serverEmail ?? firebaseUser.email ?? "",
            role: "SUPER_ADMIN",
            isActive: true,
            createdAt: {} as never,
          });
        } else if (role && ROLE_SCOPE[role as UserRole] === "GLOBAL") {
          // MANAGEMENT, FINANCE, PURCHASE_DEPT - global, no college/location scope.
          setUser({
            uid: firebaseUser.uid,
            collegeId: "",
            name: serverName ?? firebaseUser.displayName ?? "User",
            email: serverEmail ?? firebaseUser.email ?? "",
            role: role as UserRole,
            isActive: true,
            createdAt: {} as never,
          });
        } else if (role && (LOCATION_SCOPED_ROLES as string[]).includes(role)) {
          // Location-scoped users have collegeId: "" - do NOT gate on collegeId.
          setUser(
            serverProfile ?? {
              uid: firebaseUser.uid,
              collegeId: "",
              locationId: locationId ?? "",
              name: serverName ?? firebaseUser.displayName ?? "User",
              email: serverEmail ?? firebaseUser.email ?? "",
              role: role as UserRole,
              isActive: true,
              createdAt: {} as never,
            }
          );
        } else if (collegeId && role) {
          // Server already fetched the profile for claim-less users.
          // For users with JWT claims, try client-side Firestore fetch.
          let profile: FMSUser | null = serverProfile;
          let realRole: string | undefined = serverRealRole;
          if (!profile) {
            try {
              profile = await getUserById(collegeId, firebaseUser.uid);
            } catch { /* blocked by security rules - use fallback below */ }
          }
          // College Admin behaves exactly like Principal - the Firestore doc
          // keeps its real role (so it still shows up as its own staff entry),
          // but auth/UI treats it as Principal everywhere. /api/auth/session
          // does the same normalization server-side; this covers the direct
          // Firestore read path used once custom claims are already set.
          // `realRole` preserves the pre-normalization value the same way
          // api/auth/session's own `realRole` does, for the rare feature that
          // must tell College Admin apart from Principal (see FMSUser.realRole).
          if (profile && (profile.role as string) === "COLLEGE_ADMIN") {
            realRole = "COLLEGE_ADMIN";
            profile = { ...profile, role: "PRINCIPAL" };
          }
          // Same normalization, same reasoning, for Director (Super Admin-
          // provisioned, full Principal authority).
          if (profile && (profile.role as string) === "DIRECTOR") {
            realRole = "DIRECTOR";
            profile = { ...profile, role: "PRINCIPAL" };
          }
          // Same normalization, same reasoning, for a department's own office
          // head: identical authority to that department's HOD, so it reads as
          // "HOD" everywhere auth and navigation are decided. `realRole` keeps
          // the truth for the few leadership actions they're fenced out of.
          if (profile && (profile.role as string) === "DEPARTMENT_OFFICE") {
            realRole = "DEPARTMENT_OFFICE";
            profile = { ...profile, role: "HOD" };
          }
          if (profile && serverDelegatedDepartments.length > 0) {
            const own = profile.departments?.length ? profile.departments : profile.department ? [profile.department] : [];
            profile = { ...profile, departments: Array.from(new Set([...own, ...serverDelegatedDepartments])) };
          }
          setUser(
            profile
              ? {
                  ...profile,
                  // The login-token email (the actual college/login email a
                  // Firebase ID token carries) always wins over whatever
                  // happens to be stored on the profile doc's own `email`
                  // field - that field has been overwritten with a personal
                  // contact email by a stray self-service edit before (see
                  // api/college/faculty/me PATCH's own fix), so this is a
                  // defensive backstop against the sidebar ever showing the
                  // wrong email again the same way.
                  email: serverEmail ?? profile.email,
                  realRole: (realRole as UserRole | undefined) ?? profile.role,
                  roles: serverRoles,
                  // Stated explicitly once the server has answered, so authStore.setUser can tell "not
                  // read-only" (false) from "unknown" (undefined - keeps what the store already knows).
                  ...(sessionAnswered ? { readOnlyAccess: serverReadOnly } : {}),
                }
              : {
                  uid: firebaseUser.uid,
                  collegeId,
                  name: serverName ?? firebaseUser.displayName ?? "User",
                  email: serverEmail ?? firebaseUser.email ?? "",
                  role: role as UserRole,
                  realRole: (realRole as UserRole | undefined) ?? (role as UserRole),
                  roles: serverRoles,
                  ...(sessionAnswered ? { readOnlyAccess: serverReadOnly } : {}),
                  isActive: true,
                  createdAt: {} as never,
                }
          );
        } else {
          // Genuinely no account configured
          await signOut(auth);
          logout();
        }
      } catch (err) {
        // A network failure (offline, or the connection dropped mid-way) is not a reason to sign out.
        const code = (err as { code?: string } | null)?.code;
        const network = (typeof navigator !== "undefined" && navigator.onLine === false) || code === "auth/network-request-failed" || err instanceof TypeError;
        if (!(network && keepOffline())) logout();
      } finally {
        setLoading(false);
      }
    });

    return unsub;
  }, [logout, setFirebaseToken, setLoading, setUser]);

  const logoutUser = async () => {
    // Clears the httpOnly fms-session cookie server-side - signOut(auth) and
    // the store's logout() below only clear client-side state, so without
    // this the cookie (the only thing API guards/proxy.ts actually check)
    // would keep authenticating requests until it naturally expires.
    // This device stops getting the person's phone / computer alerts (needs the session, so before it is cleared).
    if (user?.uid) {
      try {
        const { forgetPushOnSignOut } = await import("@/lib/push/client");
        await forgetPushOnSignOut(user.uid);
      } catch { /* best-effort */ }
    }
    try {
      await fetch("/api/auth/session", { method: "DELETE" });
    } catch { /* best-effort - still proceed with client-side sign-out */ }
    await signOut(auth);
    logout();
  };

  return { user, isLoading, logout: logoutUser };
}
