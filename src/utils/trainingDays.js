/** A plan with this many days. The days that stay keep all they hold, also what the page doesn't show */
export const withDays = (plan, count) => Array.from({ length: count }, (_, index) => plan[index] ?? { modules: [] });

/** The numbers of the days that go when a plan has only this many, and aren't empty */
const filledDaysAfter = (plan, count) => plan.slice(count).flatMap((day, index) => {
  const number = count + index + 1;
  const hasOwnTitle = day.dayTitle && day.dayTitle !== `Day ${number}`;
  return day.modules?.length || day.dayDescription || day.date || hasOwnTitle ? [number] : [];
});

/** What to ask before a plan has only this many days. Null when nothing is lost */
export const questionBeforeDaysGo = (plan, count) => {
  const days = filledDaysAfter(plan, count).map((number) => `day ${number}`);
  if (days.length === 0) return null;
  const named = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0];
  return {
    title: `Keep only ${count === 1 ? 'one day' : `${count} days`}?`,
    message: `What is in ${named} is taken out of the plan too.`
  };
};
