import { Countdown } from './Countdown.tsx';

/** The phone's third view: the countdown under its title. */
export function PhoneHolidays() {
  return (
    <>
      <h1 className="mb-4 text-3xl font-semibold">Holidays</h1>
      <Countdown place="phone" />
    </>
  );
}
