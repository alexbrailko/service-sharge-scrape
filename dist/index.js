"use strict";
//import { Page, Browser } from 'puppeteer-core';
//import { connect, PageWithCursor as Page } from 'puppeteer-real-browser';
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildCustomConfig = void 0;
const node_cron_1 = __importDefault(require("node-cron"));
const diagnostics_1 = require("./diagnostics");
const renderMapSnapshot_1 = require("./renderMapSnapshot");
const zoopla_1 = require("./zoopla");
const helpers_1 = require("./helpers");
const hardenPage_1 = require("./hardenPage");
const report_1 = require("./report");
//import puppeteer from 'puppeteer';
const puppeteer_real_browser_1 = require("puppeteer-real-browser");
const child_process_1 = require("child_process");
const util_1 = require("util");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const execAsync = (0, util_1.promisify)(child_process_1.exec);
const isDev = process.env.NODE_ENV === 'development';
const PROFILE_DIR = process.env.CHROME_PROFILE_DIR || '';
const BASE_URL = 'https://www.zoopla.co.uk';
const STARTING_URL = 'https://www.zoopla.co.uk/for-sale/flats/london/?page_size=25&search_source=for-sale&search_source=refine&q=London&results_sort=newest_listings&is_shared_ownership=false&is_retirement_home=false&price_min=50000&price_max=99999&property_sub_type=flats&tenure=freehold&tenure=leasehold&is_auction=false&pn=1';
// The runOnInit scrape fires on every process start — including the routine
// PM2 restarts that unattended-upgrades triggers on this box, which is several
// extra full scrapes a week at an IP Cloudflare already challenges on every
// request. When set (>0), a start-up run is skipped if the last *completed*
// run is more recent than this many hours. A failed run records nothing, so it
// still gets retried on the next start. 0 (default) keeps the old behaviour.
const BOOT_RESCRAPE_MIN_HOURS = parseInt(process.env.BOOT_RESCRAPE_MIN_HOURS || '0', 10);
// dist/index.js -> project root, writable by the deploy user.
const RUN_STATE_FILE = path_1.default.join(__dirname, '..', 'run-state.json');
// src/zoopla.ts keeps the in-flight sweep position here (cwd-relative), and
// start() resumes from it. A non-empty url means a sweep never finished.
const SCRAPE_STATE_FILE = path_1.default.join(__dirname, '..', 'src', 'scrapeData.json');
const readLastCompletedRunAt = () => {
    try {
        const { lastCompletedRunAt } = JSON.parse(fs_1.default.readFileSync(RUN_STATE_FILE, 'utf8'));
        return typeof lastCompletedRunAt === 'number' ? lastCompletedRunAt : 0;
    }
    catch {
        return 0;
    }
};
const recordRunCompleted = () => {
    try {
        fs_1.default.writeFileSync(RUN_STATE_FILE, JSON.stringify({ lastCompletedRunAt: Date.now() }));
    }
    catch (e) {
        console.log('Could not persist run state:', e?.message || e);
    }
};
const readPendingResumeUrl = () => {
    try {
        const parsed = JSON.parse(fs_1.default.readFileSync(SCRAPE_STATE_FILE, 'utf8'));
        return typeof parsed?.url === 'string' ? parsed.url : '';
    }
    catch {
        return '';
    }
};
let retryCount = 0;
let currentScraperBrowser = null;
// Prevents runOnInit + the weekly cron + self-restart from stacking two scrapes.
let isRunning = false;
let isFirstRun = true;
// Kill Chrome orphaned by a previous crash/restart. puppeteer-real-browser
// launches real Chrome via chrome-launcher, whose profile dirs are /tmp/lighthouse.*.
// Linux-only (the server), and only ever called while no scrape of ours is active
// (guarded by isRunning / during shutdown), so it can never kill a live run.
const killStrayChrome = async () => {
    if (process.platform !== 'linux')
        return;
    try {
        await execAsync("pkill -f '[u]ser-data-dir=/tmp/lighthouse' || true");
        await execAsync('rm -rf /tmp/lighthouse.* || true');
        if (PROFILE_DIR) {
            const escaped = PROFILE_DIR.replace(/^(.)/, '[$1]');
            await execAsync(`pkill -f 'user-data-dir=${escaped}' || true`);
        }
    }
    catch (e) {
        console.log('killStrayChrome (non-fatal):', e?.message || e);
    }
};
const buildCustomConfig = () => {
    const config = {};
    if (!isDev)
        config.chromePath = '/usr/bin/chromium-browser';
    if (PROFILE_DIR) {
        (0, helpers_1.ensureDir)(PROFILE_DIR);
        config.userDataDir = PROFILE_DIR;
    }
    return Object.keys(config).length ? config : undefined;
};
exports.buildCustomConfig = buildCustomConfig;
const connectScraperBrowser = async () => {
    const conn = await (0, puppeteer_real_browser_1.connect)({
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--disable-features=IsolateOrigins,site-per-process',
        ],
        customConfig: (0, exports.buildCustomConfig)(),
        turnstile: true,
        connectOption: {},
        disableXvfb: false,
        ignoreAllFlags: false,
    });
    currentScraperBrowser = conn.browser;
    await (0, hardenPage_1.hardenBrowser)(conn.browser);
    await (0, hardenPage_1.hardenPage)(conn.page);
    await conn.page.setViewport({ width: 1200, height: 800 });
    return { browser: conn.browser, page: conn.page };
};
// will run every Sunday at 8:00
node_cron_1.default.schedule('0 8 * * 7', async function () {
    if (isRunning) {
        console.log('Scrape already running — skipping this trigger');
        return;
    }
    isRunning = true;
    const scheduled = !isFirstRun;
    const bootRun = isFirstRun;
    isFirstRun = false;
    // Each run gets its own retry budget (see restart()).
    retryCount = 0;
    if (bootRun && BOOT_RESCRAPE_MIN_HOURS > 0) {
        const lastRunAt = readLastCompletedRunAt();
        const hoursSince = (Date.now() - lastRunAt) / 3600000;
        // A recent completion only means "nothing to do" when no sweep is left
        // unfinished: after a give-up, scrapeData.json still holds the resume
        // position and the next start must pick the sweep back up, however
        // recently some earlier run happened to complete.
        const pendingResume = readPendingResumeUrl();
        if (lastRunAt && hoursSince < BOOT_RESCRAPE_MIN_HOURS && !pendingResume) {
            console.log(`Skipping start-up scrape — last completed run was ${hoursSince.toFixed(1)}h ago (BOOT_RESCRAPE_MIN_HOURS=${BOOT_RESCRAPE_MIN_HOURS})`);
            return;
        }
        if (pendingResume) {
            console.log('Start-up scrape: resuming unfinished sweep from saved position');
        }
    }
    try {
        // Clear any Chrome orphaned by a previous crash/restart before we start.
        await killStrayChrome();
        const { page, browser } = await connectScraperBrowser();
        try {
            await start(browser, page, scheduled);
            // await page.goto(STARTING_URL, {
            //    waitUntil: ['networkidle0', 'domcontentloaded'],
            // });
        }
        catch (e) {
            console.error('EEE', e);
            const msg = e?.message || String(e);
            if (msg.includes(zoopla_1.BLOCK_ABORT_MESSAGE)) {
                // No email here: the restart chain below will retry, and a give-up
                // alerts on its own. Alerting per abort meant a run that eventually
                // succeeded had already mailed "scrape failed".
                console.log('Run aborted by consecutive Cloudflare challenges — retries will follow');
            }
            try {
                await page.close();
            }
            catch (e) {
                console.log('Error page close');
            }
            try {
                await browser.close();
            }
            catch (e) {
                console.log('Error browser close');
            }
            // A wedged tab can keep Chrome alive past close(). It then still holds
            // the profile lock, and Chrome refuses to start on a locked profile —
            // which is how the relaunch below used to fail with ECONNREFUSED and
            // the run silently gave up. Make sure the process tree is really gone.
            await killStrayChrome();
            await (0, helpers_1.delay)(10000);
            // Create a fresh connection and restart from clean state
            await restart(scheduled);
        }
    }
    finally {
        isRunning = false;
    }
}, {
    runOnInit: true,
});
const start = async (browser, page, scheduled = false) => {
    const prisma = isDev ? null : await (0, zoopla_1.connectPrisma)();
    if (isDev) {
        console.log('[dev] running without a database — scraped data will be logged');
    }
    const savedUrl = (0, zoopla_1.readScrapedData)();
    const url = savedUrl ? savedUrl : STARTING_URL;
    await page.goto(BASE_URL, {
        waitUntil: 'domcontentloaded',
    });
    //await agreeOnTerms(page);
    await (0, zoopla_1.preparePages)(url, prisma, page, browser, connectScraperBrowser);
    recordRunCompleted();
    try {
        const pages = await browser.pages();
        await Promise.all(pages.map((p) => p.close().catch(() => { })));
        await browser.close();
        currentScraperBrowser = null;
    }
    catch (e) {
        // ignore
    }
    currentScraperBrowser = null;
    if (prisma)
        await prisma.$disconnect();
    // Scrape finished — email the weekly report. Throttled internally to once/week,
    // so the runOnInit re-scrape on every PM2 restart won't spam. Never let a report
    // failure surface as a scrape failure.
    if (isDev) {
        console.log('[dev] skipping weekly report');
        return;
    }
    try {
        await (0, report_1.sendWeeklyReport)({ scheduled });
    }
    catch (e) {
        console.error('Weekly report failed:', e?.message || e);
    }
};
const restart = async (scheduled = false) => {
    // Consider exponential backoff for repeated retries:
    // retryCount was only ever bumped once per failure before, so a relaunch that
    // itself failed (locked profile, see killStrayChrome) ended the run silently
    // at 1/3 retries. Loop until the budget is actually used up.
    while (retryCount < 3) {
        const delayMs = Math.min(2 ** retryCount * 60000, 300000); // Up to 5 minutes
        console.log(`Retrying after ${delayMs / 1000} seconds...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs)); // Wait before restarting
        retryCount++; // Increment retry count
        // Never relaunch on top of a Chrome that close() failed to terminate.
        await killStrayChrome();
        let browser = null;
        try {
            const conn = await connectScraperBrowser();
            browser = conn.browser;
            await start(conn.browser, conn.page, scheduled);
            return;
        }
        catch (error) {
            console.error('Error during restart:', error?.message || error);
            // A failed attempt leaves its browser (and the profile lock) behind.
            try {
                await browser?.close();
            }
            catch (e) {
                // ignore
            }
            await killStrayChrome();
        }
    }
    console.log('Maximum retries reached, restarting PM2 process...');
    try {
        await (0, report_1.sendFailureAlert)('Scraper failed after 3 retries; restarting the PM2 process. ' +
            'If a sweep was unfinished, the restart resumes it and you get the report email when it completes.');
    }
    catch (e) {
        // sendFailureAlert already swallows its own errors; ignore.
    }
    try {
        // Run PM2 restart command
        (0, child_process_1.exec)('pm2 restart scraper', (error, stdout, stderr) => {
            if (error) {
                console.error('Failed to restart PM2 process:', error);
            }
            else {
                console.log('PM2 restart initiated:', stdout);
            }
            process.exit(1); // Exit the process to ensure PM2 restarts it
        });
    }
    catch (pmError) {
        console.error('Failed to execute PM2 restart command:', pmError);
        process.exit(1);
    }
};
// Periodic diagnostics logging is dev-only (noisy); the browser cleanup below is NOT.
let stopDiagnostics = null;
if (isDev) {
    stopDiagnostics = (0, diagnostics_1.startPeriodicDiagnostics)(60000, () => ({
        scraperBrowser: currentScraperBrowser,
        snapshotBrowser: (0, renderMapSnapshot_1.getSharedSnapshotBrowser)(),
    }));
}
// Graceful shutdown — ALWAYS registered (production included) so a PM2 stop or
// restart closes Chrome instead of orphaning it. This is the core leak fix:
// previously these handlers were inside `if (isDev)` and never ran on the server.
let shuttingDown = false;
async function gracefulShutdown(code = 0) {
    if (shuttingDown)
        return; // ignore duplicate signals
    shuttingDown = true;
    console.log('Shutting down - closing browsers');
    try {
        if (currentScraperBrowser) {
            const pages = await currentScraperBrowser.pages().catch(() => []);
            await Promise.all(pages.map((p) => p.close().catch(() => { })));
            await currentScraperBrowser.close().catch(() => { });
        }
    }
    catch (e) {
        console.log('Error closing scraper browser', e);
    }
    try {
        await (0, renderMapSnapshot_1.closeSharedSnapshotBrowser)();
    }
    catch (e) {
        console.log('Error closing snapshot browser', e);
    }
    // Belt-and-braces: even if puppeteer's close() left the chrome-launcher
    // process behind, make sure nothing survives into the next start.
    try {
        await killStrayChrome();
    }
    catch (e) { }
    try {
        stopDiagnostics?.();
    }
    catch (e) { }
    process.exit(code);
}
process.on('SIGINT', () => {
    console.log('SIGINT received');
    void gracefulShutdown(0);
});
process.on('SIGTERM', () => {
    console.log('SIGTERM received');
    void gracefulShutdown(0);
});
process.on('uncaughtException', (err) => {
    console.error('uncaughtException', err);
    void gracefulShutdown(1);
});
//# sourceMappingURL=index.js.map