<script setup lang="ts">
/**
 * Where the sensors go: three rendered scenes (hardware/render/scenes.py) that
 * wipe into each other as the page scrolls past a sticky frame. GSAP drives
 * the scrubbed timeline and loads only when the section comes near.
 *
 * On touch screens, and with reduced motion, the scenes are plain pictures in
 * the page flow instead. A frame pinned to the screen cannot sit still on a
 * phone: the address bar hides and returns as the scroll direction changes, the
 * visible screen grows and shrinks around the frame, and the story looks as if
 * it is resizing under the finger.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useLocale } from '../composables/useLocale';
import { imageQuality } from '../composables/useImageQuality';

const { t, n } = useLocale();

// Each scene at 960, 1800 and 2880 px wide; the browser picks by screen width and
// pixel density. The 2880 px version is offered only on a good connection.
const SRC = import.meta.glob<string>('../assets/places/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});
const WIDTHS = imageQuality() === 'high' ? [960, 1800, 2880] : [960, 1800];
const url = (id: string, w: number): string => SRC[`../assets/places/${id}-${w}.webp`];
const srcset = (id: string): string => WIDTHS.map((w) => `${url(id, w)} ${w}w`).join(', ');

/** `focus` keeps the hardware in frame when a tall screen crops the picture. */
const PLACES = [
  { id: 'street', focus: '53% 45%' },
  { id: 'roof', focus: '82% 62%' },
  { id: 'balcony', focus: '52% 35%' },
] as const;

const motion = ref(
  typeof window === 'undefined' ||
    (!window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      !window.matchMedia('(pointer: coarse)').matches),
);
const track = ref<HTMLElement | null>(null);
let cleanup: (() => void) | null = null;
let io: IntersectionObserver | null = null;

async function animate(): Promise<void> {
  const el = track.value;
  if (!el) return;
  const [{ gsap }, { ScrollTrigger }] = await Promise.all([
    import('gsap'),
    import('gsap/ScrollTrigger'),
  ]);
  gsap.registerPlugin(ScrollTrigger);
  // A phone's address bar hides and returns while scrolling. Do not re-measure for it.
  ScrollTrigger.config({ ignoreMobileResize: true });
  const frame = el.firstElementChild as HTMLElement;
  const ctx = gsap.context(() => {
    const figs = gsap.utils.toArray<HTMLElement>('[data-place]', el);
    const bars = gsap.utils.toArray<HTMLElement>('[data-bar]', el);
    // Each scene holds for 2 units; the next one wipes up over the last 0.8.
    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      // Start and end come from the track and its sticky frame (both sized from --stable-vh),
      // never from the window height, so the address bar cannot shift the story.
      scrollTrigger: {
        trigger: el,
        start: () => `top top+=${Number.parseFloat(getComputedStyle(frame).top) || 0}`,
        end: () => `+=${el.offsetHeight - frame.offsetHeight}`,
        scrub: 0.5,
      },
    });
    figs.forEach((fig, i) => {
      const img = fig.querySelector('img');
      const cap = fig.querySelector('figcaption');
      const at = i === 0 ? 0 : i * 2 - 0.8;
      if (i > 0) {
        tl.fromTo(
          fig,
          { clipPath: 'inset(100% 0% 0% 0%)' },
          { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.8, ease: 'power2.inOut' },
          at,
        );
        tl.fromTo(cap, { autoAlpha: 0, y: 32 }, { autoAlpha: 1, y: 0, duration: 0.4 }, at + 0.5);
      }
      tl.fromTo(img, { scale: 1.14 }, { scale: 1, duration: i === 0 ? 2 : 2.8 }, at);
      tl.fromTo(bars[i], { scaleX: 0 }, { scaleX: 1, duration: i === 0 ? 2 : 2.8 }, at);
      if (i < figs.length - 1) {
        tl.to(cap, { autoAlpha: 0, y: -24, duration: 0.3 }, i * 2 + 1.5 - 0.8);
      }
    });
  }, el);
  cleanup = () => ctx.revert();
}

onMounted(() => {
  if (!motion.value || !track.value) return;
  // Load GSAP only when the story is about to scroll into view.
  io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io?.disconnect();
        io = null;
        void animate();
      }
    },
    { rootMargin: '100% 0px' },
  );
  io.observe(track.value);
});

onBeforeUnmount(() => {
  io?.disconnect();
  cleanup?.();
});
</script>

<template>
  <div
    v-if="motion"
    ref="track"
    class="relative h-[calc(var(--stable-vh,1svh)*340)]"
    role="group"
    :aria-label="t('mission.placesTitle')"
  >
    <div
      class="sticky top-14 h-[calc(var(--stable-vh,1svh)*100-3.5rem)] overflow-hidden bg-[#2a2420] sm:top-16 sm:h-[calc(var(--stable-vh,1svh)*100-4rem)]"
    >
      <figure
        v-for="(p, i) in PLACES"
        :key="p.id"
        data-place
        class="absolute inset-0 m-0"
        :style="i > 0 ? { clipPath: 'inset(100% 0% 0% 0%)' } : undefined"
      >
        <img
          :src="url(p.id, 960)"
          :srcset="srcset(p.id)"
          sizes="100vw"
          :alt="t(`mission.places.${p.id}.alt`)"
          :loading="i === 0 ? 'eager' : 'lazy'"
          decoding="async"
          class="size-full object-cover will-change-transform"
          :style="{ objectPosition: p.focus }"
        />
        <figcaption
          class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pt-24 pb-6 text-white sm:px-8 sm:pb-10 landscape:max-lg:pt-12 landscape:max-lg:pb-4"
          :style="i > 0 ? { opacity: 0, visibility: 'hidden' } : undefined"
        >
          <div class="mx-auto max-w-6xl">
            <p class="text-sm text-white/70 tabular-nums">
              {{ t('mission.placeOf', { n: n(i + 1), total: n(PLACES.length) }) }}
            </p>
            <h3
              class="mt-1 text-[clamp(1.5rem,1.1rem+2vw,2.75rem)] leading-tight font-semibold tracking-[-0.02em]"
            >
              {{ t(`mission.places.${p.id}.title`) }}
            </h3>
            <p
              class="mt-2 max-w-xl text-[0.9375rem] text-white/85 sm:text-lg landscape:max-lg:text-sm"
            >
              {{ t(`mission.places.${p.id}.body`) }}
            </p>
          </div>
        </figcaption>
      </figure>

      <!-- progress through the three scenes -->
      <div class="absolute inset-x-0 top-0 px-4 pt-4 sm:px-8" aria-hidden="true">
        <div class="mx-auto flex max-w-6xl gap-1.5">
          <span
            v-for="p in PLACES"
            :key="p.id"
            class="h-1 flex-1 overflow-hidden rounded-full bg-white/30"
          >
            <span data-bar class="block h-full origin-left scale-x-0 bg-white rtl:origin-right" />
          </span>
        </div>
      </div>
    </div>
  </div>

  <!-- touch screens and reduced motion: the scenes in the page flow, nothing pinned -->
  <ul v-else class="grid grid-cols-1 gap-1 lg:grid-cols-3">
    <li v-for="(p, i) in PLACES" :key="p.id">
      <figure class="relative m-0 overflow-hidden bg-[#2a2420]">
        <img
          :src="url(p.id, 960)"
          :srcset="srcset(p.id)"
          sizes="(min-width: 64rem) 34vw, 100vw"
          :alt="t(`mission.places.${p.id}.alt`)"
          :loading="i === 0 ? 'eager' : 'lazy'"
          decoding="async"
          class="aspect-[4/5] w-full object-cover sm:aspect-[16/10] lg:aspect-[4/5]"
          :style="{ objectPosition: p.focus }"
        />
        <figcaption
          class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-20 pb-5 text-white sm:px-8 sm:pb-8 lg:px-6"
        >
          <p class="text-sm text-white/70 tabular-nums">
            {{ t('mission.placeOf', { n: n(i + 1), total: n(PLACES.length) }) }}
          </p>
          <h3 class="mt-1 text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {{ t(`mission.places.${p.id}.title`) }}
          </h3>
          <p class="mt-2 max-w-xl text-[0.9375rem] text-white/85">
            {{ t(`mission.places.${p.id}.body`) }}
          </p>
        </figcaption>
      </figure>
    </li>
  </ul>
</template>
