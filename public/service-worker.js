// AutFill Service Worker
// Handles messaging between popup and content scripts.

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // ── Inspect active tab ──────────────────────────────────────────────────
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

        // Inject content script
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"],
        });

        // Ask content script to inspect
        const result = await chrome.tabs.sendMessage(tab.id, {
          type: "AUTFILL_INSPECT_PAGE",
        });

        console.log(`[AutFill SW] Inspection complete: totalFields=${result?.totalFields ?? 0}`);
        sendResponse({ success: true, data: result });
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

  // ── Execute autofill ────────────────────────────────────────────────────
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

        console.log(
          `[AutFill SW] EXECUTE_AUTOFILL tabId=${tab.id} mappings=${message.fieldMappings?.length ?? 0}`
        );

        // Inject content script
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content.js"],
        });

        // Send fill instructions
        const result = await chrome.tabs.sendMessage(tab.id, {
          type: "AUTFILL_EXECUTE",
          data: { fieldMappings: message.fieldMappings },
        });

        console.log(`[AutFill SW] Autofill complete: successCount=${result?.successCount ?? 0}`);
        sendResponse({ success: true, data: result });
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
