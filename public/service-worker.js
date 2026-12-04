// AutFill Service Worker
// Coordinates multi-frame inspection, dynamic change notifications, and verified autofill.

// Chrome gives no time limit on these calls, so one unresponsive frame could
// leave the popup on "Inspecting..." forever.
const INJECT_ALL_TIMEOUT_MS = 4000;
const INJECT_TOP_TIMEOUT_MS = 5000;
const INSPECT_TIMEOUT_MS = 10000;
const EXECUTE_TIMEOUT_MS = 90000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function inject(tabId, allFrames) {
  return withTimeout(
    chrome.scripting.executeScript({
      target: allFrames ? { tabId, allFrames: true } : { tabId },
      files: ["content.js"],
      // Do not wait for slow or never-finishing frames (ads, embeds) to load
      injectImmediately: true,
    }),
    allFrames ? INJECT_ALL_TIMEOUT_MS : INJECT_TOP_TIMEOUT_MS,
    "The page did not respond. Close any open popup on the page, reload it and try again."
  );
}

async function injectContentScript(tabId) {
  try {
    const frames = await inject(tabId, true);
    const ids = (frames || []).map((r) => r.frameId).filter((id) => typeof id === "number");
    return ids.length ? [...new Set(ids)].sort((a, b) => a - b) : [0];
  } catch (err) {
    console.warn("[AutFill SW] allFrames injection fell back to top frame:", err?.message || err);
    await inject(tabId, false);
    return [0];
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // ── Inspect active tab across all accessible frames ───────────────────────
  if (message.type === "INSPECT_ACTIVE_TAB") {
    async function inspectActiveTab() {
      try {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });

        if (!tab?.id) {
          throw new Error("No active browser tab found.");
        }

        console.log(`[AutFill SW] INSPECT_ACTIVE_TAB tabId=${tab.id}`);

        const frameIds = await injectContentScript(tab.id);

        const combinedFields = [];
        const inaccessibleFrames = [];
        let pageMeta = { title: tab.title || "", url: tab.url || "" };
        let dynamicVersion = 0;

        // Ask all frames at once, so slow frames do not add up
        const replies = frameIds.map((frameId) => {
          const reply = withTimeout(
            chrome.tabs.sendMessage(tab.id, { type: "AUTFILL_INSPECT_PAGE", frameId }, { frameId }),
            INSPECT_TIMEOUT_MS,
            "Frame did not respond in time"
          );
          reply.catch(() => {}); // handled in the loop below
          return reply;
        });

        for (const [position, frameId] of frameIds.entries()) {
          try {
            const frameResult = await replies[position];
            if (frameId === 0 && frameResult?.error) throw new Error(frameResult.error);
            if (!frameResult || frameResult.error) continue;

            if (frameId === 0 && frameResult.page) {
              pageMeta = frameResult.page;
              dynamicVersion = Math.max(dynamicVersion, frameResult.dynamicVersion || 0);
            }
            if (Array.isArray(frameResult.inaccessibleFrames)) {
              inaccessibleFrames.push(...frameResult.inaccessibleFrames);
            }
            if (Array.isArray(frameResult.fields)) {
              for (const f of frameResult.fields) {
                const globalIndex = combinedFields.length;
                combinedFields.push({
                  ...f,
                  index: globalIndex,
                  frameId,
                  frameFieldIndex: f.frameFieldIndex ?? f.index,
                  websiteFieldId:
                    frameId === 0
                      ? f.websiteFieldId
                      : `f${frameId}_${f.websiteFieldId || `field_${globalIndex}`}`,
                });
              }
            }
          } catch (frameMsgErr) {
            console.warn(`[AutFill SW] frame ${frameId} failed:`, frameMsgErr?.message || frameMsgErr);
            // Without the main page there is nothing useful to report
            if (frameId === 0) {
              throw new Error("The page did not respond. Reload the page and try again.");
            }
            inaccessibleFrames.push({
              frameId,
              reason: frameMsgErr?.message || "Frame did not respond to inspection",
            });
          }
        }

        console.log(
          `[AutFill SW] Inspection complete: frames=${frameIds.length} totalFields=${combinedFields.length} inaccessible=${inaccessibleFrames.length}`
        );

        sendResponse({
          success: true,
          data: {
            page: pageMeta,
            totalFields: combinedFields.length,
            fields: combinedFields,
            frameCount: frameIds.length,
            inaccessibleFrames,
            dynamicVersion,
          },
        });
      } catch (error) {
        console.error("[AutFill SW] Inspection error:", error);
        sendResponse({
          success: false,
          error: error.message || "Unable to inspect this webpage.",
        });
      }
    }

    inspectActiveTab();
    return true;
  }

  // ── Execute autofill partitioned by frameId ───────────────────────────────
  if (message.type === "EXECUTE_AUTOFILL") {
    async function executeAutofill() {
      try {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });

        if (!tab?.id) {
          throw new Error("No active browser tab found.");
        }

        const fieldMappings = Array.isArray(message.fieldMappings) ? message.fieldMappings : [];
        console.log(
          `[AutFill SW] EXECUTE_AUTOFILL tabId=${tab.id} mappings=${fieldMappings.length}`
        );

        const byFrame = new Map();
        for (const m of fieldMappings) {
          const fid = typeof m.frameId === "number" ? m.frameId : 0;
          if (!byFrame.has(fid)) byFrame.set(fid, []);
          byFrame.get(fid).push({
            ...m,
            globalIndex: m.index,
            index: typeof m.frameFieldIndex === "number" ? m.frameFieldIndex : m.index,
          });
        }

        const targetFrames = [...byFrame.keys()];
        await injectContentScript(tab.id);

        const aggregatedResults = [];
        for (const frameId of targetFrames) {
          const frameMappings = byFrame.get(frameId);
          try {
            const frameRes = await withTimeout(
              chrome.tabs.sendMessage(
                tab.id,
                { type: "AUTFILL_EXECUTE", data: { fieldMappings: frameMappings } },
                { frameId }
              ),
              EXECUTE_TIMEOUT_MS,
              "Filling timed out. Reload the page and try again."
            );
            const rawResults = Array.isArray(frameRes?.results) ? frameRes.results : [];
            for (const r of rawResults) {
              aggregatedResults.push({
                ...r,
                frameId,
                index: typeof r.globalIndex === "number" ? r.globalIndex : r.index,
              });
            }
          } catch (frameErr) {
            for (const m of frameMappings) {
              aggregatedResults.push({
                index: m.globalIndex,
                autfillUid: m.autfillUid,
                frameId,
                success: false,
                verified: false,
                status: "failed",
                reason: frameErr?.message || "Target frame could not be reached",
              });
            }
          }
        }

        aggregatedResults.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        const successCount = aggregatedResults.filter((r) => r.success).length;
        const verifiedCount = aggregatedResults.filter((r) => r.verified || r.success).length;

        console.log(
          `[AutFill SW] Autofill complete: successCount=${successCount} verifiedCount=${verifiedCount}`
        );

        sendResponse({
          success: true,
          data: {
            success: true,
            results: aggregatedResults,
            successCount,
            verifiedCount,
          },
        });
      } catch (error) {
        console.error("[AutFill SW] Execute error:", error);
        sendResponse({
          success: false,
          error: error.message || "Unable to autofill.",
        });
      }
    }

    executeAutofill();
    return true;
  }
});