import { describe, expect, it } from "vitest";
import { holidaysBaseFor } from "./holidaysBase";

describe("holidaysBaseFor", () => {
  it.each([
    ["/principal/holiday-calendar", "/principal/holiday-calendar"],
    ["/college-admin/holiday-calendar", "/principal/holiday-calendar"],
    ["/college-office/holidays/import", "/college-office/holidays"],
    ["/academics/holidays", "/academics/holidays"],
  ])("%s -> %s", (path, base) => expect(holidaysBaseFor(path)).toBe(base));
});
