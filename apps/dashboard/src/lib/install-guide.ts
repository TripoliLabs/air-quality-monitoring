/**
 * How to put Atrigrid on a phone's home screen, browser by browser.
 *
 * Chromium on Android (Chrome, Edge, Samsung Internet, Opera) and on desktop can
 * install in one press when it offers the `beforeinstallprompt` event; the app uses
 * that first (usePwa.ts). Nothing else has such an API. iOS gives a web page no way
 * to install itself in any browser, and Firefox on Android has none either, so for
 * those the guide says where to tap. Apps with a browser of their own (Instagram,
 * the Google app, WhatsApp…) cannot install at all; the guide sends the reader to
 * the real browser first.
 *
 * Steps are message keys under `install.steps`, so both languages share the logic.
 */

export type InstallOs = 'ios' | 'android' | 'desktop';

export type InstallBrowser =
  'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'opera' | 'google' | 'inapp' | 'other';

export interface InstallDevice {
  os: InstallOs;
  browser: InstallBrowser;
  /** Safari 26 moved Share into the ⋯ menu. */
  safariMajor: number | null;
  ipad: boolean;
}

export type InstallStep =
  | 'iosShareBottom'
  | 'iosShareTop'
  | 'iosDots'
  | 'iosShareInMenu'
  | 'iosMenuShare'
  | 'iosAddToHome'
  | 'iosAdd'
  | 'openInSafari'
  | 'androidMenu'
  | 'androidMenuBottom'
  | 'androidAddToHome'
  | 'androidInstall'
  | 'samsungAddPage'
  | 'samsungHome'
  | 'firefoxAddApp'
  | 'openInChrome'
  | 'thenRepeat'
  | 'done';

export interface InstallGuide {
  steps: InstallStep[];
  /** Not a browser that can install: the page has to be opened in one that can. */
  escape: boolean;
}

const IN_APP =
  /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Snapchat|TikTok|musical_ly|Bytedance|LinkedInApp|Twitter|Line\/|WhatsApp/;

export function detectInstallDevice(ua: string, maxTouchPoints = 0): InstallDevice {
  // iPadOS asks for the desktop site and reads as a Mac; a touch screen gives it away.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  const ios = ipad || /iPhone|iPod/.test(ua);
  const android = !ios && /Android/.test(ua);
  const os: InstallOs = ios ? 'ios' : android ? 'android' : 'desktop';

  let browser: InstallBrowser = 'other';
  if (IN_APP.test(ua)) {
    browser = 'inapp';
  } else if (ios) {
    if (/GSA\//.test(ua)) browser = 'google';
    else if (/CriOS/.test(ua)) browser = 'chrome';
    else if (/EdgiOS/.test(ua)) browser = 'edge';
    else if (/FxiOS/.test(ua)) browser = 'firefox';
    else if (/OPiOS|OPT\//.test(ua)) browser = 'opera';
    // Anything else that still names Safari is Safari; an app's own view names nothing.
    else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = 'safari';
    else browser = 'inapp';
  } else if (android) {
    // `wv` marks Android's embedded web view, which is what an app shows a link in.
    if (/GSA\//.test(ua)) browser = 'google';
    else if (/; wv\)/.test(ua)) browser = 'inapp';
    else if (/SamsungBrowser/.test(ua)) browser = 'samsung';
    else if (/EdgA/.test(ua)) browser = 'edge';
    else if (/Firefox/.test(ua)) browser = 'firefox';
    else if (/OPR\/|Opera/.test(ua)) browser = 'opera';
    else if (/Chrome\//.test(ua)) browser = 'chrome';
  } else {
    if (/Edg\//.test(ua)) browser = 'edge';
    else if (/Firefox\//.test(ua)) browser = 'firefox';
    else if (/OPR\//.test(ua)) browser = 'opera';
    else if (/Chrome\//.test(ua)) browser = 'chrome';
    else if (/Safari\//.test(ua)) browser = 'safari';
  }

  const version = os === 'ios' && browser === 'safari' ? /Version\/(\d+)/.exec(ua) : null;
  return { os, browser, safariMajor: version ? Number(version[1]) : null, ipad };
}

function ios(device: InstallDevice): InstallGuide {
  switch (device.browser) {
    case 'safari':
      if (device.ipad) {
        return { escape: false, steps: ['iosShareTop', 'iosAddToHome', 'iosAdd', 'done'] };
      }
      // An unknown version is treated as the current one.
      if ((device.safariMajor ?? 26) >= 26) {
        return {
          escape: false,
          steps: ['iosDots', 'iosShareInMenu', 'iosAddToHome', 'iosAdd', 'done'],
        };
      }
      return { escape: false, steps: ['iosShareBottom', 'iosAddToHome', 'iosAdd', 'done'] };
    case 'chrome':
      return { escape: false, steps: ['iosShareTop', 'iosAddToHome', 'iosAdd', 'done'] };
    case 'edge':
    case 'firefox':
    case 'opera':
    case 'other':
      return { escape: false, steps: ['iosMenuShare', 'iosAddToHome', 'iosAdd', 'done'] };
    default:
      // The Google app and apps with their own browser: Safari has to do it.
      return { escape: true, steps: ['openInSafari', 'thenRepeat'] };
  }
}

function android(device: InstallDevice): InstallGuide {
  switch (device.browser) {
    case 'samsung':
      return {
        escape: false,
        steps: ['androidMenuBottom', 'samsungAddPage', 'samsungHome', 'done'],
      };
    case 'firefox':
      return { escape: false, steps: ['androidMenu', 'firefoxAddApp', 'done'] };
    case 'google':
    case 'inapp':
      return { escape: true, steps: ['openInChrome', 'thenRepeat'] };
    default:
      return {
        escape: false,
        steps: ['androidMenu', 'androidAddToHome', 'androidInstall', 'done'],
      };
  }
}

/**
 * The steps for a device, or `null` when there is nothing to show: a desktop
 * browser either offers its own install button (handled by the prompt) or cannot
 * install at all.
 */
export function installGuideFor(device: InstallDevice): InstallGuide | null {
  if (device.os === 'ios') return ios(device);
  if (device.os === 'android') return android(device);
  return null;
}
