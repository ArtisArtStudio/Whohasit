/**
 * Code.gs — Scratch-Off Game Backend
 * ─────────────────────────────────────────────────────────────────────────────
 * Google Apps Script Web App
 *
 * Responsibilities:
 *   1. Receive multipart FormData POST from admin.html
 *   2. Create a Game folder in Google Drive
 *   3. Upload groom image to that folder
 *   4. Log game metadata to a Google Sheet
 *   5. Return JSON with { success, gameId, gameLink } or { success: false, error }
 *
 * Deploy as:  Execute as → Me  |  Who has access → Anyone
 * ─────────────────────────────────────────────────────────────────────────────
 */


// ─── CONFIG — fill these in before deploying ─────────────────────────────────

const CONFIG = {
  // Google Drive folder ID where all game sub-folders will be created.
  // Open the parent folder in Drive → copy the ID from the URL:
  //   https://drive.google.com/drive/folders/THIS_PART_HERE
  PARENT_FOLDER_ID: "1dGuMCfSTLPCekeunDw5kiMawJ8y0Tkse",

  // Google Sheets spreadsheet ID for the game registry.
  // Open the sheet → copy the ID from the URL:
  //   https://docs.google.com/spreadsheets/d/THIS_PART_HERE/edit
  SHEET_ID: "1EdR3dPHXcKN2NGPW3tYhprgq8b8B3OxsdWU4v5NpYow",

  // Name of the sheet tab to write game records into.
  SHEET_TAB: "Games",

  // Your GitHub Pages game base URL (no trailing slash).
  //GAME_BASE_URL: "https://YOUR_USERNAME.github.io/YOUR_REPO",
};


// ─── ENTRY POINT ─────────────────────────────────────────────────────────────

/**
 * doPost(e)
 * Called by Google's infrastructure when the Web App receives a POST request.
 * Routes based on the `action` parameter in the FormData payload.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}  JSON response
 */
function doPost(e) {
  try {
    const action = e.parameter.action;
    Logger.log("=== REMOTE EXECUTION START ===");
    Logger.log("action: " + action);
    Logger.log("All parameters: " + JSON.stringify(Object.keys(e.parameter)));

    if (action === "createGame") {
      return handleCreateGame(e);
    } else if (action === "getGameData") {
      return handleGetGameData(e);
    } else if (action === "registerPlayer") {
      return handleRegisterPlayer(e);
    }

    return jsonResponse({ success: false, error: "Unknown action: " + action });

  } catch (err) {
    // Top-level safety net — always return valid JSON even on unexpected errors
    Logger.log("FATAL ERROR in doPost: " + err.message);
    Logger.log("Stack: " + err.stack);
    return jsonResponse({ success: false, error: err.message, details: err.stack });
  }
}

/**
 * doGet(e)
 * Handles GET requests — useful for a health check during setup.
 * Visit the /exec URL directly in a browser to confirm the script is live.
 */
function doGet(e) {
  return ContentService
    .createTextOutput(JSON.stringify({ status: "ok", message: "Scratch Game GAS backend is live." }))
    .setMimeType(ContentService.MimeType.JSON);
}


// ─── HANDLER ─────────────────────────────────────────────────────────────────

/**
 * handleCreateGame(e)
 * Main business logic for creating a new game.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function handleCreateGame(e) {
  // ── 1. Parse text parameters from the FormData payload ────────────────────
  // Text fields are always available via e.parameter (singular).
  var gameId      = e.parameter.gameId;
  var maxPlayers  = parseInt(e.parameter.maxPlayers, 10);
  var winnerIndex = parseInt(e.parameter.winnerIndex, 10);
  var createdAt   = new Date().toISOString();

  // Basic validation
  if (!gameId)            throw new Error("Missing gameId");
  if (isNaN(maxPlayers))  throw new Error("Invalid maxPlayers");
  if (isNaN(winnerIndex)) throw new Error("Invalid winnerIndex");
  
  var groomName = e.parameter.groomName || "Unknown";

  // Debug logging
  Logger.log("=== CREATE GAME ===");
  Logger.log("gameId: " + gameId);
  Logger.log("groomName: " + groomName);
  Logger.log("maxPlayers: " + maxPlayers);
  Logger.log("winnerIndex: " + winnerIndex);
  Logger.log("e.parameter keys: " + Object.keys(e.parameter).join(", "));

  // ── 2. Create a dedicated folder for this game in Google Drive ────────────
  var parentFolder = DriveApp.getFolderById(CONFIG.PARENT_FOLDER_ID);
  var gameFolder   = parentFolder.createFolder(gameId);
  var gameFolderId = gameFolder.getId();
  Logger.log("Created folder: " + gameFolderId);

  // ── 3. Upload groom image to the game folder ──────────────────────────────
  var groomUrl = null;
  var groomFileId = null;
  
  // Try to get base64-encoded image from new method
  var base64Image = e.parameter.groomImageBase64;
  var imageName = e.parameter.groomImageName || "groom.jpg";
  var imageType = e.parameter.groomImageType || "image/jpeg";
  
  if (base64Image) {
    Logger.log("Received base64 image, length: " + base64Image.length);
    var uploadResult = uploadBase64ToGDrive(base64Image, imageName, imageType, gameFolder);
    groomUrl = uploadResult.url;
    groomFileId = uploadResult.fileId;
  } else {
    // Fallback to old multipart method
    Logger.log("No base64 image, trying multipart blob...");
    var uploadResult = uploadFileToDrive(e, "groomImage", gameFolder);
    groomUrl = uploadResult.url;
    groomFileId = uploadResult.fileId;
  }
  
  Logger.log("groomUrl: " + groomUrl);
  Logger.log("groomFileId: " + groomFileId);

  // ── 4. Make the game folder publicly readable ─────────────────────────────
  // Required so the player frontend can load images without authentication.
  gameFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  // ── 5. Write game-meta.json into the game folder ──────────────────────────
  // The player frontend fetches this file to learn the winner index and image URLs.
  var metadata = {
    gameId:      gameId,
    maxPlayers:  maxPlayers,
    winnerIndex: winnerIndex,
    createdAt:   createdAt,
    images: {
      groom: groomUrl
    }
  };

  var metaBlob = Utilities.newBlob(
    JSON.stringify(metadata, null, 2),
    "application/json",
    "game-meta.json"
  );
  var metaFile   = gameFolder.createFile(metaBlob);
  metaFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  var metaFileId = metaFile.getId();

  // ── 6. Log the game record to Google Sheets ───────────────────────────────
  logToSheet({
    gameId:       gameId,
    name:         groomName,
    maxPlayers:   maxPlayers,
    winnerIndex:  winnerIndex,
    createdAt:    createdAt,
    gameFolderId: gameFolderId,
    metaFileId:   metaFileId,
    groomUrl:     groomUrl,
    groomFileId:  groomFileId
  });

  // ── 7. Return the public game link ────────────────────────────────────────
  //var gameLink = CONFIG.GAME_BASE_URL + "/?game=" + gameId;

  return jsonResponse({
    success:     true,
    gameId:      gameId,
    gameFolderId: gameFolderId,
    metaFileId:  metaFileId,
    metaUrl:     "https://drive.google.com/uc?id=" + metaFileId,
    groomUrl:    groomUrl,
    debug: {
      blobReceived: e.parameter.groomImage ? true : false,
      blobType: typeof e.parameter.groomImage,
      blobName: e.parameter.groomImage ? e.parameter.groomImage.getName() : null,
      allParams: Object.keys(e.parameter)
    }
  });
}


/**
 * handleGetGameData(e)
 * Retrieves game data from the spreadsheet for a specific gameId.
 * Returns game metadata and player connection status.
 * If the requesting player is the winner, includes groomBase64.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function handleGetGameData(e) {
  var gameId = e.parameter.gameId;
  var playerNum = parseInt(e.parameter.playerNum, 10) || null;
  
  if (!gameId) {
    return jsonResponse({ success: false, error: "Missing gameId" });
  }

  try {
    var ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
    var sheet = ss.getSheetByName(CONFIG.SHEET_TAB);
    
    if (!sheet) {
      return jsonResponse({ success: false, error: "Game not found" });
    }

    var data = sheet.getDataRange().getValues();
    var gameRow = null;
    var gameRowIndex = -1;

    // Find the game row
    for (var i = 1; i < data.length; i++) {
      if (data[i][0] === gameId) {
        gameRow = data[i];
        gameRowIndex = i;
        break;
      }
    }

    if (!gameRow) {
      return jsonResponse({ success: false, error: "Game not found" });
    }

    // Extract game data
    var gameData = {
      gameId:      gameRow[0],
      groomName:   gameRow[1],
      maxPlayers:  gameRow[2],
      winnerIndex: gameRow[3],
      createdAt:   gameRow[4],
      groomUrl:    gameRow[7],
      connectedPlayers: 0,
      playerStatus: {}
    };

    // If this player is the winner, fetch and include base64
    if (playerNum && playerNum === gameRow[3]) {
      var groomFileId = gameRow[8];
      if (groomFileId) {
        try {
          var file = DriveApp.getFileById(groomFileId);
          var blob = file.getBlob();
          gameData.groomBase64 = Utilities.base64Encode(blob.getBytes());
          gameData.groomMimeType = blob.getContentType();
        } catch (err) {
          Logger.log("Error fetching groom image for winner: " + err.message);
        }
      }
    }

    // Count connected players and record identifier strings
    for (var p = 0; p < 20; p++) {
      var playerColIndex = 8 + p + 1; // +1 because we added groomFileId
      var playerNumLoop = p + 1;
      var status = gameRow[playerColIndex] || "";
      gameData.playerStatus["player" + playerNumLoop] = status;
      if (status !== "") {
        gameData.connectedPlayers++;
      }
    }

    return jsonResponse({
      success: true,
      data: gameData
    });

  } catch (err) {
    Logger.log("ERROR in handleGetGameData: " + err.message);
    return jsonResponse({ success: false, error: err.message });
  }
}


/**
 * handleRegisterPlayer(e)
 * Registers a player connection for a specific gameId.
 * Finds the first empty player column and writes "connected" to it.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function handleRegisterPlayer(e) {
  var gameId = e.parameter.gameId;
  var clientId = e.parameter.clientId || "";
  
  if (!gameId) {
    return jsonResponse({ success: false, error: "Missing gameId" });
  }

  try {
    var ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
    var sheet = ss.getSheetByName(CONFIG.SHEET_TAB);
    
    if (!sheet) {
      return jsonResponse({ success: false, error: "Game not found" });
    }

    var data = sheet.getDataRange().getValues();
    var gameRowIndex = -1;

    // Find the game row
    for (var i = 1; i < data.length; i++) {
      if (data[i][0] === gameId) {
        gameRowIndex = i + 1; // Sheets are 1-indexed
        break;
      }
    }

    if (gameRowIndex === -1) {
      return jsonResponse({ success: false, error: "Game not found" });
    }

    // Check if this clientId already has a slot
    var playerNum = -1;
    var currentCount = 0;
    for (var p = 0; p < 20; p++) {
      var playerColIndex = 9 + p;
      var cellValue = data[gameRowIndex - 1][playerColIndex] || "";
      if (cellValue !== "") {
        currentCount++;
        if (cellValue === clientId && clientId !== "") {
          playerNum = p + 1;
          break;
        }
      }
    }

    // if already registered, just return existing number
    if (playerNum !== -1) {
      return jsonResponse({ success: true, playerNum: playerNum });
    }

    // if game is full, refuse
    var maxPlayers = parseInt(sheet.getRange(gameRowIndex, 3).getValue(), 10);
    if (currentCount >= maxPlayers) {
      return jsonResponse({ success: false, error: "Game is full" });
    }

    // otherwise assign a new slot
    for (var p = 0; p < 20; p++) {
      var playerColIndex2 = 9 + p;
      var cellVal2 = data[gameRowIndex - 1][playerColIndex2] || "";
      if (cellVal2 === "") {
        playerNum = p + 1;
        sheet.getRange(gameRowIndex, playerColIndex2 + 1).setValue(clientId || "connected");
        Logger.log("Player registered for game " + gameId + ": player" + playerNum + " id=" + clientId);
        break;
      }
    }

    return jsonResponse({
      success: true,
      playerNum: playerNum
    });

  } catch (err) {
    Logger.log("ERROR in handleRegisterPlayer: " + err.message);
    return jsonResponse({ success: false, error: err.message });
  }
}


// ─── HELPERS ─────────────────────────────────────────────────────────────────

/**
 * uploadBase64ToGDrive(base64String, fileName, mimeType, folder)
 * Decodes a base64-encoded file and uploads it to Drive.
 * This method is more reliable than binary file uploads with Google Apps Script.
 *
 * @param {string} base64String - Base64-encoded file data (without data URI prefix)
 * @param {string} fileName - Name for the file
 * @param {string} mimeType - MIME type (e.g., "image/jpeg")
 * @param {GoogleAppsScript.Drive.Folder} folder - Target folder
 * @returns {string|null} - Public URL or null if failed
 */
function uploadBase64ToGDrive(base64String, fileName, mimeType, folder) {
  try {
    Logger.log("uploadBase64ToGDrive: fileName=" + fileName + ", mimeType=" + mimeType);
    
    // Decode base64 to blob
    var decoded = Utilities.base64Decode(base64String);
    var blob = Utilities.newBlob(decoded, mimeType, fileName);
    
    Logger.log("Decoded blob size: " + blob.getBytes().length);
    
    // Upload to Drive
    var file = folder.createFile(blob);
    
    // Set sharing permissions - try multiple approaches for reliability
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (shareErr) {
      Logger.log("Warning: setSharing failed: " + shareErr.message);
    }
    
    // Also try setting sharing on the parent folder if needed
    try {
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (folderErr) {
      Logger.log("Warning: folder sharing failed: " + folderErr.message);
    }
    
    var fileUrl = "https://drive.google.com/uc?id=" + file.getId() + "&export=view";
    Logger.log("Base64 file uploaded successfully: " + fileUrl);
    Logger.log("File sharing set to: " + file.getSharingAccess() + " / " + file.getSharingPermission());
    
    return { url: fileUrl, fileId: file.getId() };
  } catch (err) {
    Logger.log("ERROR in uploadBase64ToGDrive: " + err.message);
    return { url: null, fileId: null };
  }
}


/**
 * uploadFileToDrive(e, fieldName, folder)
 * Uploads a single file from the FormData payload to a Drive folder.
 * Returns the public direct-download URL, or null if the field is absent.
 *
 * HOW GAS HANDLES MULTIPART FILE UPLOADS:
 *   Both text fields AND file blobs are accessed via e.parameter[key] (singular).
 *   e.parameters (plural) is an object of string arrays for text fields only —
 *   file blobs are never present there. GAS parses the multipart boundary
 *   automatically and hands you the Blob object directly via e.parameter.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @param {string} fieldName          FormData field name (e.g. "groomImage")
 * @param {GoogleAppsScript.Drive.Folder} folder
 * @returns {string|null}
 */
function uploadFileToDrive(e, fieldName, folder) {
  // Try e.parameters first (plural) - this is sometimes more reliable for files
  var blob = null;
  
  if (e.parameters && e.parameters[fieldName] && e.parameters[fieldName].length > 0) {
    blob = e.parameters[fieldName][0];
  }
  
  // Fallback to e.parameter (singular)
  if (!blob) {
    blob = e.parameter[fieldName];
  }

  // If still no blob, try checking if it exists as a string (filename only)
  if (!blob && e.parameter[fieldName] && typeof e.parameter[fieldName] === "string") {
    // Sometimes GAS stores just the filename, not the blob
    return { url: null, fileId: null };
  }

  if (!blob || typeof blob === "string") {
    return { url: null, fileId: null };
  }

  // Preserve the original filename the browser sent.
  var originalName = blob.getName() || fieldName;
  blob.setName(originalName);

  // Write the blob to Drive and make it publicly readable.
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  // Return a URL the game frontend can use directly as an <img> src.
  var fileUrl = "https://drive.google.com/uc?id=" + file.getId();
  return { url: fileUrl, fileId: file.getId() };
}


function logToSheet(record) {
  var ss    = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  var sheet = ss.getSheetByName(CONFIG.SHEET_TAB);

  // Create the tab if it doesn't exist yet
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEET_TAB);
  }

  // Check and update headers if necessary
  if (sheet.getLastRow() > 0) {
    var currentHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var hasGroomFileId = currentHeaders.length >= 9 && currentHeaders[8] === "groomFileId";
    if (!hasGroomFileId) {
      // Insert groomFileId column after groomUrl (column 8)
      sheet.insertColumnAfter(8);
      sheet.getRange(1, 9).setValue("groomFileId");
      sheet.getRange(1, 9).setFontWeight("bold");
    }
  }

  // Write column headers on very first use
  if (sheet.getLastRow() === 0) {
    var headers = ["gameId", "name", "maxPlayers", "winnerIndex", "createdAt",
                   "gameFolderId", "metaFileId", "groomUrl", "groomFileId"];
    // Add player columns (player1 through player20)
    for (var p = 1; p <= 20; p++) {
      headers.push("player" + p);
    }
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  }

  // Build row data with player columns initialized as empty
  var rowData = [
    record.gameId,
    record.name,
    record.maxPlayers,
    record.winnerIndex,
    record.createdAt,
    record.gameFolderId,
    record.metaFileId,
    record.groomUrl,
    record.groomFileId
  ];
  
  // Add 20 empty player columns
  for (var p = 1; p <= 20; p++) {
    rowData.push("");
  }
  
  // Append the game record as a new row
  sheet.appendRow(rowData);
}


/**
 * jsonResponse(data)
 * Wraps any object as a JSON ContentService TextOutput.
 *
 * @param {Object} data
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}