import { describe, expect, it } from "vitest";

import { createLineReconciler } from "../../services/echoFilter";

const TEXT = "Script [Info]: ThemedProjectionManager.lua: LoadingCompleteEnd";

describe("createLineReconciler", () => {
  it("treats a realtime line as a first sighting and its file copy as an echo", () => {
    const reconciler = createLineReconciler();
    expect(reconciler.observe(TEXT, "dbwin")).toBe(true);
    expect(reconciler.observe(TEXT, "file")).toBe(false);
  });

  it("treats a file line with no realtime sighting as first", () => {
    const reconciler = createLineReconciler();
    expect(reconciler.observe(TEXT, "file")).toBe(true);
    expect(reconciler.observe(TEXT, "file")).toBe(true);
  });

  it("strips the game uptime stamp from either side", () => {
    const reconciler = createLineReconciler();
    reconciler.observe(`123.456 ${TEXT}`, "dbwin");
    expect(reconciler.observe(`999.001 ${TEXT}\r`, "file")).toBe(false);

    reconciler.observe(TEXT, "dbwin");
    expect(reconciler.observe(`  12.5 ${TEXT}`, "file")).toBe(false);
  });

  it("pairs repeated identical text one for one, oldest first", () => {
    const reconciler = createLineReconciler();
    reconciler.observe(TEXT, "dbwin");
    reconciler.observe(TEXT, "dbwin");
    expect(reconciler.observe(TEXT, "file")).toBe(false);
    expect(reconciler.observe(TEXT, "file")).toBe(false);
    expect(reconciler.observe(TEXT, "file")).toBe(true);
  });

  it("does not pair different text", () => {
    const reconciler = createLineReconciler();
    reconciler.observe(TEXT, "dbwin");
    expect(reconciler.observe(`${TEXT} again`, "file")).toBe(true);
    expect(reconciler.observe(TEXT, "file")).toBe(false);
  });

  it("queues each sub-line of a multi-line realtime message", () => {
    const reconciler = createLineReconciler();
    expect(reconciler.observe("first line\r\n\r\nsecond line\n", "dbwin")).toBe(true);
    expect(reconciler.observe("10.000 first line", "file")).toBe(false);
    expect(reconciler.observe("10.001 second line", "file")).toBe(false);
    expect(reconciler.observe("10.001 second line", "file")).toBe(true);
  });

  it("drops pending sightings far behind a consumed one", () => {
    const reconciler = createLineReconciler();
    reconciler.observe("lost line", "dbwin");
    for (let i = 0; i < 70; i += 1) reconciler.observe(`filler ${i}`, "dbwin");
    // Consuming a recent sighting proves older ones never reach the file.
    expect(reconciler.observe("filler 69", "file")).toBe(false);
    expect(reconciler.observe("lost line", "file")).toBe(true);
    // Sightings within the slack of the consumed one stay pending.
    expect(reconciler.observe("filler 60", "file")).toBe(false);
  });

  it("evicts the oldest sighting once the pending cap is exceeded", () => {
    const reconciler = createLineReconciler();
    for (let i = 0; i < 1025; i += 1) reconciler.observe(`line ${i}`, "dbwin");
    expect(reconciler.observe("line 0", "file")).toBe(true);
    expect(reconciler.observe("line 1", "file")).toBe(false);
  });

  it("forgets everything on clear", () => {
    const reconciler = createLineReconciler();
    reconciler.observe(TEXT, "dbwin");
    reconciler.clear();
    expect(reconciler.observe(TEXT, "file")).toBe(true);
  });
});
