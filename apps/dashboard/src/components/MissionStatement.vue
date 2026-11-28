<script setup lang="ts">
/**
 * Why Atrigrid exists, in one statement: Tripoli has almost no numbers, so its
 * decisions are made blind; Atrigrid measures and publishes. The three facts
 * brighten one by one as the reader scrolls past (GSAP, loaded on demand).
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useLocale } from '../composables/useLocale';

const { t } = useLocale();
const FACTS = ['air', 'power', 'blind'] as const;

const root = ref<HTMLElement | null>(null);
const reduced =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let cleanup: (() => void) | null = null;
let io: IntersectionObserver | null = null;

async function animate(): Promise<void> {
  const el = root.value;
  if (!el) return;
  const [{ gsap }, { ScrollTrigger }] = await Promise.all([
    import('gsap'),
    import('gsap/ScrollTrigger'),
  ]);
  gsap.registerPlugin(ScrollTrigger);
  // A phone's address bar hides and returns while scrolling. Do not re-measure for it.
  ScrollTrigger.config({ ignoreMobileResize: true });
  const ctx = gsap.context(() => {
    gsap.utils.toArray<HTMLElement>('[data-fact]', el).forEach((fact) => {
      gsap.fromTo(
        fact,
        { opacity: 0.22 },
        {
          opacity: 1,
          ease: 'none',
          scrollTrigger: { trigger: fact, start: 'top 85%', end: 'top 55%', scrub: 0.4 },
        },
      );
    });
    gsap.from('[data-turn]', {
      opacity: 0,
      y: 24,
      duration: 0.8,
      ease: 'power3.out',
      scrollTrigger: { trigger: '[data-turn]', start: 'top 85%', once: true },
    });
  }, el);
  cleanup = () => ctx.revert();
}

onMounted(() => {
  if (reduced || !root.value) return;
  io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io?.disconnect();
        io = null;
        void animate();
      }
    },
    { rootMargin: '50% 0px' },
  );
  io.observe(root.value);
});

onBeforeUnmount(() => {
  io?.disconnect();
  cleanup?.();
});
</script>

<template>
  <section ref="root" aria-labelledby="mission-title" class="mission text-white">
    <div class="shell py-20 sm:py-28 lg:py-36">
      <h2
        id="mission-title"
        class="max-w-4xl text-[clamp(2.25rem,1.2rem+4.6vw,5rem)] leading-[1.02] font-semibold tracking-[-0.035em]"
      >
        {{ t('mission.statement.title') }}
      </h2>
      <ul class="mt-10 max-w-3xl space-y-4 sm:mt-14 sm:space-y-6">
        <li
          v-for="id in FACTS"
          :key="id"
          data-fact
          class="text-[clamp(1.25rem,1rem+1.2vw,2rem)] leading-snug font-medium text-white"
        >
          {{ t(`mission.statement.${id}`) }}
        </li>
      </ul>
      <div data-turn class="mt-14 max-w-2xl border-s-2 border-[#63c7e3] ps-5 sm:mt-20">
        <p class="text-lg text-white/80 sm:text-xl">{{ t('mission.statement.turn') }}</p>
        <p class="mt-4 text-lg font-semibold text-[#8fdcf0] sm:text-xl">
          {{ t('mission.statement.next') }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* The same deep navy in both themes: this is the page's one dark moment. */
.mission {
  background:
    radial-gradient(60rem 30rem at 85% 0%, rgb(10 103 136 / 0.45), transparent 70%), #0c2231;
}
</style>
