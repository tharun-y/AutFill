// AutFill Service Worker
// Coordinates multi-frame inspection, dynamic change notifications, and verified autofill.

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

        let frameIds = [0];
        try {
          const injectedFrames = await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ["content.js"],
          });
          const discoveredIds = Array.isArray(injectedFrames)
            ? injectedFrames.map((r) => r.frameId).filter((id) => typeof id === "number")
            : [];
          if (discoveredIds.length > 0) {
            frameIds = [...new Set(discoveredIds)].sort((a, b) => a - b);
          }
        } catch (allFramesErr) {
          console.warn(
            "[AutFill SW] allFrames injection fell back to top frame:",
            allFramesErr?.message || allFramesErr
          );
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["content.js"],
          });
        }

        const combinedFields = [];
        const inaccessibleFrames = [];
        let pageMeta = { title: tab.title || "", url: tab.url || "" };
        let dynamicVersion = 0;

        for (const frameId of frameIds) {
          try {
            const frameResult = await chrome.tabs.sendMessage(
              tab.id,
              { type: "AUTFILL_INSPECT_PAGE", frameId },
              { frameId }
            );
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
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ["content.js"],
          });
        } catch {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["content.js"],
          });
        }

        const aggregatedResults = [];
        for (const frameId of targetFrames) {
          const frameMappings = byFrame.get(frameId);
          try {
            const frameRes = await chrome.tabs.sendMessage(
              tab.id,
              {
                type: "AUTFILL_EXECUTE",
                data: { fieldMappings: frameMappings },
              },
              { frameId }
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
