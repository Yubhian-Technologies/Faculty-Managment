import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { leadershipPostOf, postOnlyHolderUids } from "@/lib/roles/leadershipPosts";
import { PRINCIPAL_SEAT_TITLES, leadershipPostTitle, seatTitleOf } from "@/lib/roles/seatRoles";

type Seat = { role: string; label: string; holderUid: string | null; isActive?: boolean };

function db(seats: Seat[]): Firestore {
  const query = (rows: Seat[]) => ({
    where: (field: keyof Seat, _op: string, value: unknown) => query(rows.filter((r) => r[field] === value)),
    get: async () => ({ docs: rows.map((r) => ({ data: () => r })) }),
  });
  return { collection: () => ({ doc: () => ({ collection: () => query(seats) }) }) } as unknown as Firestore;
}

describe("leadership posts", () => {
  it("titles Principal-level seats; the Vice Principal is not one", () => {
    expect(PRINCIPAL_SEAT_TITLES).toEqual(["Principal", "Vice Chancellor", "Pro Vice Chancellor", "Registrar"]);
    expect(leadershipPostTitle(" pro  vice chancellor ")).toBe("Pro Vice Chancellor");
    expect(leadershipPostTitle("Vice Principal")).toBeNull();
    expect(seatTitleOf("PRINCIPAL", "Principal (old label)")).toBe("Principal");
    expect(seatTitleOf("HOD", "Registrar")).toBeNull();
  });

  it("finds the post only on an active PRINCIPAL seat", async () => {
    const seats: Seat[] = [
      { role: "PRINCIPAL", label: "Registrar", holderUid: "reg" },
      { role: "PRINCIPAL", label: "Principal", holderUid: "pri" },
      { role: "VICE_PRINCIPAL", label: "Vice Principal", holderUid: "vp" },
      { role: "VICE_PRINCIPAL", label: "Vice Chancellor", holderUid: "unconverted" },
      { role: "PRINCIPAL", label: "Vice Chancellor", holderUid: "gone", isActive: false },
    ];
    expect(await leadershipPostOf(db(seats), "c", "reg")).toBe("Registrar");
    for (const uid of ["pri", "vp", "unconverted", "gone"]) expect(await leadershipPostOf(db(seats), "c", uid)).toBeNull();
  });

  it("leaves post-only holders out of 'the Principal', but not a Principal who also holds a post", async () => {
    const seats: Seat[] = [
      { role: "PRINCIPAL", label: "Principal", holderUid: "both" },
      { role: "PRINCIPAL", label: "Pro Vice Chancellor", holderUid: "both" },
      { role: "PRINCIPAL", label: "Registrar", holderUid: "reg" },
    ];
    expect([...(await postOnlyHolderUids(db(seats), "c"))]).toEqual(["reg"]);
  });
});
