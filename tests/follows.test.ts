import { describe, expect, it } from "vitest";
import { FOLLOWS_KEY, FOLLOWS_MAX, loadFollows, toggleFollow } from "@/lib/follows";

const A = "0x" + "a".repeat(40);
const B = "0x" + "B".repeat(40);

describe("follows", () => {
  it("is empty when unread, unreadable or not a list, and keeps only addresses, lowercased, once", () => {
    localStorage.clear();
    expect(loadFollows()).toEqual([]);
    localStorage.setItem(FOLLOWS_KEY, "{");
    expect(loadFollows()).toEqual([]);
    localStorage.setItem(FOLLOWS_KEY, '{"a":1}');
    expect(loadFollows()).toEqual([]);
    localStorage.setItem(FOLLOWS_KEY, JSON.stringify([A, B, B.toLowerCase(), 5, "bob"]));
    expect(loadFollows()).toEqual([A, B.toLowerCase()]);
  });
  it("follows and unfollows, newest first, up to the cap", () => {
    localStorage.clear();
    expect(toggleFollow(A)).toEqual([A]);
    expect(toggleFollow(B)).toEqual([B.toLowerCase(), A]);
    expect(toggleFollow(A)).toEqual([B.toLowerCase()]);
    localStorage.setItem(FOLLOWS_KEY, JSON.stringify(Array.from({ length: FOLLOWS_MAX }, (_, i) => "0x" + i.toString(16).padStart(40, "0"))));
    expect(toggleFollow(A)).toHaveLength(FOLLOWS_MAX);
    expect(loadFollows()[0]).toBe(A);
  });
});
