import { describe, expect, it } from "vitest";
import { profileLinkFor } from "./profileLinks";

describe("profileLinkFor", () => {
  it("builds each service's profile address from a bare ID", () => {
    expect(profileLinkFor("orcid", "0000-0002-1825-0097")).toBe("https://orcid.org/0000-0002-1825-0097");
    expect(profileLinkFor("scopus", "57190000000")).toBe("https://www.scopus.com/authid/detail.uri?authorId=57190000000");
    expect(profileLinkFor("googleScholar", "abcDEF123")).toBe("https://scholar.google.com/citations?user=abcDEF123");
    expect(profileLinkFor("researcherId", "A-1234-2015")).toBe("https://www.webofscience.com/wos/author/rid/A-1234-2015");
  });

  it("uses a pasted address as it is, or puts https in front of a bare host", () => {
    expect(profileLinkFor("orcid", "https://orcid.org/0000-0002-1825-0097")).toBe("https://orcid.org/0000-0002-1825-0097");
    expect(profileLinkFor("orcid", "orcid.org/0000-0002-1825-0097")).toBe("https://orcid.org/0000-0002-1825-0097");
    expect(profileLinkFor("irins", "https://vishnu.irins.org/profile/1")).toBe("https://vishnu.irins.org/profile/1");
  });

  it("is null for nothing, free text, or an IRINS ID that names no site", () => {
    expect(profileLinkFor("orcid", "")).toBeNull();
    expect(profileLinkFor("orcid", undefined)).toBeNull();
    expect(profileLinkFor("scopus", "not available")).toBeNull();
    expect(profileLinkFor("irins", "12345")).toBeNull();
  });

  it("keeps odd characters out of the address", () => {
    expect(profileLinkFor("googleScholar", "a&b=c")).toBe("https://scholar.google.com/citations?user=a%26b%3Dc");
  });
});
