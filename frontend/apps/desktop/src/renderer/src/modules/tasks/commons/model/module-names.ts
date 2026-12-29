import type { ViewModule } from '@/shared/api'

/** What the modules of the rail are called. */
export const moduleNames: Record<ViewModule, string> = {
  tasks: 'Задачи',
  calendar: 'Календарь',
  focus: 'Фокус',
  report: 'Отчёт',
}
