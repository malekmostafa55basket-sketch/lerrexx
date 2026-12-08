LERREX - two camo zip hoodies, with backend
============================================

RUN IT ON YOUR MAC
1. Install Node.js (the LTS version, 22 or newer) from https://nodejs.org
2. Open the Terminal app and go into this folder:
      cd path/to/lerrex-zip-site
   (tip: type "cd " then drag the folder into the Terminal window)
3. Start the server:
      node server.js
4. Open http://localhost:3000 for the shop.
5. Open http://localhost:3000/admin to see orders. The password is printed
   in the Terminal the first time and saved in data/admin-password.txt.
   (The username can be anything.)

WHAT THE BACKEND DOES
- Orders are saved in a database file: data/lerrex.db (SQLite)
- Prices live in the database; the server calculates the total itself
- /admin shows all orders and lets you change an order's status and the prices

LINK ORDERS TO GOOGLE SHEETS
Every new order is added as a row in your Google Sheet (the database stays as a backup).
1. Go to sheets.google.com and create a blank sheet. Name it "Lerrex orders".
2. In the sheet: Extensions > Apps Script.
3. Delete the code there, paste everything from google-sheet-script.gs.
4. Change CHANGE-ME-to-a-long-random-text to your own long random text (copy it).
5. Click Deploy > New deployment > the gear icon > Web app.
   Execute as: Me.   Who has access: Anyone.   Click Deploy and allow access.
6. Copy the Web app URL (it ends with /exec).
7. Open config.json in this folder with TextEdit and fill in:
      "sheetsWebhookUrl": "the /exec URL",
      "sheetsSecret": "the same long random text from step 4"
   Keep the quotes. Save the file.
8. Stop the server (Control + C) and start it again: node server.js
   Terminal will print: Google Sheets link: ON
If you change the script later, use Deploy > Manage deployments > edit > New version.
If the internet or Google is down, the order is still saved and is sent again within a minute.

PUTTING IT ONLINE
GitHub Pages cannot run a backend. Use a host that runs Node.js
(Render, Railway, Fly.io). Set ADMIN_PASSWORD as an environment variable,
keep the data folder on a persistent disk or orders will be lost,
and use HTTPS so the admin password is protected.

Optional environment variables: PORT, ADMIN_PASSWORD, CURRENCY (default LE), DATA_DIR
To change product names, prices or images at the start, edit the seed in
server.js and delete data/lerrex.db so it is created again.
