import { router } from 'expo-router';

export function openCard(
  params:
    | { kind: 'driver'; route: string; stop: string; phase: 'board' | 'ride' }
    | { kind: 'help'; place?: string },
): void {
  router.push({ pathname: '/card', params });
}
