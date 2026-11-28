import { describe, expect, it } from 'vitest';
import ar from '../src/i18n/ar';
import en from '../src/i18n/en';
import { detectInstallDevice, installGuideFor, type InstallStep } from '../src/lib/install-guide';

const UA = {
  iphoneSafari17:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneSafari26:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F90 Instagram 338.0.0.25.115',
  ipadAsMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidSamsung:
    'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36',
  desktopChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

describe('detectInstallDevice', () => {
  it('reads iPhone browsers', () => {
    expect(detectInstallDevice(UA.iphoneSafari17)).toMatchObject({
      os: 'ios',
      browser: 'safari',
      safariMajor: 17,
      ipad: false,
    });
    expect(detectInstallDevice(UA.iphoneSafari26).safariMajor).toBe(26);
    expect(detectInstallDevice(UA.iphoneChrome).browser).toBe('chrome');
    expect(detectInstallDevice(UA.iphoneInstagram).browser).toBe('inapp');
  });

  it('tells an iPad that says it is a Mac from a Mac', () => {
    expect(detectInstallDevice(UA.ipadAsMac, 5)).toMatchObject({ os: 'ios', ipad: true });
    expect(detectInstallDevice(UA.ipadAsMac, 0)).toMatchObject({
      os: 'desktop',
      browser: 'safari',
    });
  });

  it('reads Android browsers', () => {
    expect(detectInstallDevice(UA.androidChrome)).toMatchObject({
      os: 'android',
      browser: 'chrome',
    });
    expect(detectInstallDevice(UA.androidSamsung).browser).toBe('samsung');
    expect(detectInstallDevice(UA.androidFirefox).browser).toBe('firefox');
    expect(detectInstallDevice(UA.androidWebView).browser).toBe('inapp');
  });

  it('reads a desktop', () => {
    expect(detectInstallDevice(UA.desktopChrome)).toMatchObject({
      os: 'desktop',
      browser: 'chrome',
    });
  });
});

describe('installGuideFor', () => {
  const guide = (ua: string, touch = 0) => installGuideFor(detectInstallDevice(ua, touch));

  it('follows where Safari keeps Share', () => {
    expect(guide(UA.iphoneSafari17)?.steps[0]).toBe('iosShareBottom');
    expect(guide(UA.iphoneSafari26)?.steps.slice(0, 2)).toEqual(['iosDots', 'iosShareInMenu']);
    expect(guide(UA.ipadAsMac, 5)?.steps[0]).toBe('iosShareTop');
  });

  it('sends in-app browsers to a real one', () => {
    expect(guide(UA.iphoneInstagram)).toEqual({
      escape: true,
      steps: ['openInSafari', 'thenRepeat'],
    });
    expect(guide(UA.androidWebView)?.escape).toBe(true);
  });

  it('has Android steps per browser', () => {
    expect(guide(UA.androidChrome)?.steps).toContain('androidAddToHome');
    expect(guide(UA.androidSamsung)?.steps).toContain('samsungAddPage');
    expect(guide(UA.androidFirefox)?.steps).toContain('firefoxAddApp');
  });

  it('has nothing to say on a desktop', () => {
    expect(guide(UA.desktopChrome)).toBeNull();
  });

  it('every step it can return has text in both languages', () => {
    const steps = new Set<InstallStep>();
    for (const [ua, touch] of [
      ...Object.values(UA).map((u) => [u, 0] as const),
      [UA.ipadAsMac, 5] as const,
    ]) {
      for (const step of guide(ua, touch)?.steps ?? []) steps.add(step);
    }
    for (const step of steps) {
      expect(en.install.steps[step], step).toBeTruthy();
      expect(ar.install.steps[step], step).toBeTruthy();
    }
  });
});
