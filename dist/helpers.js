"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractLatLong = exports.autoScroll = exports.navigateWithRetry = exports.isNMonthsApart = exports.numberDifferencePercentage = exports.delay = exports.extractNumberFromText = exports.incrementPrice = exports.updateURLParameter = exports.moreThanXHoursAgo = exports.isBeforeToday = exports.findMatchedElement = exports.extractNumberFromString = exports.numberWithCommas = exports.ensureDir = exports.normalizeListingUrl = void 0;
const moment_1 = __importDefault(require("moment"));
const fs_1 = __importDefault(require("fs"));
const normalizeListingUrl = (rawUrl) => {
    if (!rawUrl)
        return rawUrl;
    try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname}`;
    }
    catch {
        return rawUrl.split('?')[0].split('#')[0];
    }
};
exports.normalizeListingUrl = normalizeListingUrl;
const ensureDir = (dirPath) => {
    if (!dirPath)
        return;
    try {
        fs_1.default.mkdirSync(dirPath, { recursive: true });
    }
    catch (e) {
        console.log('ensureDir failed:', e?.message || e);
    }
};
exports.ensureDir = ensureDir;
function numberWithCommas(x) {
    return x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
exports.numberWithCommas = numberWithCommas;
function extractNumberFromString(string) {
    const str = string.match(/\d+\,\d+|\d+\b|\d+(?=\w)/g);
    if (!str)
        return null;
    const removeCommas = str[0].replaceAll(',', '');
    return parseInt(removeCommas);
}
exports.extractNumberFromString = extractNumberFromString;
function findMatchedElement($, selector, matcher) {
    return $(selector).filter(function () {
        const reg = new RegExp(matcher, 'ig');
        return reg.test($(this).text());
    });
}
exports.findMatchedElement = findMatchedElement;
function isBeforeToday(date) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return date < today;
}
exports.isBeforeToday = isBeforeToday;
function moreThanXHoursAgo(date, hours = 1) {
    const HOURS = 1000 * 60 * (60 * hours);
    const hoursAgo = Date.now() - HOURS;
    return date < hoursAgo;
}
exports.moreThanXHoursAgo = moreThanXHoursAgo;
function updateURLParameter(url, param, paramVal) {
    var newAdditionalURL = '';
    var tempArray = url.split('?');
    var baseURL = tempArray[0];
    var additionalURL = tempArray[1];
    var temp = '';
    if (additionalURL) {
        tempArray = additionalURL.split('&');
        for (var i = 0; i < tempArray.length; i++) {
            if (tempArray[i].split('=')[0] != param) {
                newAdditionalURL += temp + tempArray[i];
                temp = '&';
            }
        }
    }
    var rows_txt = temp + '' + param + '=' + paramVal;
    return baseURL + '?' + newAdditionalURL + rows_txt;
}
exports.updateURLParameter = updateURLParameter;
const incrementPrice = (price, isMax) => {
    let newPrice = price;
    //let maxPrice = newPrice;
    if (isMax) {
        newPrice++;
        // console.log('maxPrice1', maxPrice);
    }
    if (newPrice < 1000000) {
        newPrice = newPrice + 50000;
    }
    // else if (newPrice >= 1000000 && newPrice < 3000000) {
    //   newPrice = newPrice + 100000;
    // }
    else {
        newPrice = newPrice + 500000;
    }
    if (isMax) {
        return newPrice - 1;
    }
    return newPrice;
};
exports.incrementPrice = incrementPrice;
const extractNumberFromText = (el, str) => {
    const elem = el.text().toLowerCase();
    const cutText = elem.substr(elem.indexOf(str) + str.length);
    const index = cutText.indexOf('£');
    if (index > 20)
        return null;
    if (cutText.substr(0, 30).search(/(n\/a)/) > -1 ||
        cutText.substr(0, 30).includes('tbc')) {
        return null;
    }
    const newText = cutText.substring(index).substr(0, 30);
    const extractNumber = extractNumberFromString(newText);
    if (extractNumber === null)
        return null;
    if (newText.includes('pm') ||
        newText.includes('month') ||
        newText.includes('pcm')) {
        return extractNumber * 12;
    }
    if (newText.includes('per quarter')) {
        return extractNumber * 4;
    }
    return extractNumber;
};
exports.extractNumberFromText = extractNumberFromText;
async function delay(customDelay) {
    const delay = Math.floor(Math.random() * (4000 - 2000 + 1)) + 2000;
    return await new Promise((resolve) => setTimeout(resolve, customDelay ? customDelay : delay));
}
exports.delay = delay;
function numberDifferencePercentage(num1, num2, percent = 5) {
    // Handle division by zero
    if (num2 === 0) {
        return false;
    }
    // Calculate the absolute difference
    const difference = Math.abs(num1 - num2);
    // Calculate the percentage difference
    const percentageDifference = (difference / Math.abs(num2)) * 100;
    // Check if difference is more than 5%
    return percentageDifference > percent;
}
exports.numberDifferencePercentage = numberDifferencePercentage;
function isNMonthsApart(date1, date2, months = 3) {
    const moment1 = (0, moment_1.default)(date1);
    const moment2 = (0, moment_1.default)(date2);
    // Calculate the absolute difference in months
    const monthsDiff = Math.abs(moment1.diff(moment2, 'months'));
    // Check if the difference is greater than or equal to 3 months
    return monthsDiff >= months;
}
exports.isNMonthsApart = isNMonthsApart;
async function navigateWithRetry(page, url, errMsg) {
    const MAX_RETRIES = 3; // Define maximum retries here
    let retries = 1;
    while (retries <= MAX_RETRIES) {
        try {
            await new Promise((resolve) => setTimeout(resolve, 30000));
            await Promise.all([
                page.waitForNavigation(),
                page.goto(url, {
                    waitUntil: ['networkidle0', 'domcontentloaded'],
                    timeout: 10000,
                }),
            ]);
            break;
        }
        catch (e) {
            if (e instanceof Error && e.message.includes('navigating')) {
                console.log(`Error: Navigation failed for ${url}, retrying (${retries}/${MAX_RETRIES})`);
                retries++;
            }
            else {
                throw new Error(`Error: ${e}, ${errMsg}`); // Re-throw other errors
            }
        }
    }
    console.error(`Error: Navigation failed for ${url} after ${MAX_RETRIES} retries`);
}
exports.navigateWithRetry = navigateWithRetry;
// Listing detail pages lazy-load below-the-fold widgets (the 'Local area' map,
// points of interest, etc.) only once scrolled into view. Scroll through the
// page so those sections render into the DOM before we snapshot page.content().
async function autoScroll(page) {
    try {
        await page.evaluate(async () => {
            await new Promise((resolve) => {
                let total = 0;
                let ticks = 0;
                const step = 600;
                const timer = setInterval(() => {
                    window.scrollBy(0, step);
                    total += step;
                    ticks += 1;
                    // stop at the bottom, or after a hard cap (~9s) so we never hang
                    if (total >= document.body.scrollHeight - window.innerHeight ||
                        ticks > 60) {
                        clearInterval(timer);
                        resolve();
                    }
                }, 150);
            });
        });
    }
    catch (e) {
        // non-fatal — proceed with whatever rendered
    }
}
exports.autoScroll = autoScroll;
const extractLatLong = (srcset) => {
    if (!srcset)
        return null; // no local-area map on this listing — not an error
    try {
        // `srcset` may carry an image descriptor or several candidates
        // ("url 2x" or "url1 1x, url2 2x"). The map URL itself contains commas
        // (lon,lat,zoom), so split on whitespace and take the first URL token.
        let url = srcset.trim().split(/\s+/)[0];
        if (!url)
            return null;
        if (url.startsWith('//'))
            url = 'https:' + url; // protocol-relative URL
        const parsedUrl = new URL(url);
        const coordSegment = parsedUrl.pathname.split('/')[4]; // e.g. '0.023261,51.407275,13'
        if (!coordSegment)
            return null;
        const [longitudeStr, latitudeStr] = coordSegment.split(',');
        if (!latitudeStr ||
            !longitudeStr ||
            isNaN(parseFloat(latitudeStr)) ||
            isNaN(parseFloat(longitudeStr))) {
            return null;
        }
        return `${latitudeStr},${longitudeStr}`;
    }
    catch (error) {
        console.error('Error extracting coordinates:', error instanceof Error ? error.message : error);
        return null;
    }
};
exports.extractLatLong = extractLatLong;
//# sourceMappingURL=helpers.js.map