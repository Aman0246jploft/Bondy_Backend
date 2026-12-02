const moment = require('moment-timezone');

const tzMapping = {
  EST: "America/New_York",
  EDT: "America/New_York",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  MST: "America/Denver",
  MDT: "America/Denver",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  AST: "America/Halifax",
  ADT: "America/Halifax",
  HST: "Pacific/Honolulu",
  AKST: "America/Anchorage",
  AKDT: "America/Anchorage",
  GMT: "Europe/London",
  BST: "Europe/London",
  CET: "Europe/Paris",
  CEST: "Europe/Paris",
  EET: "Europe/Athens",
  EEST: "Europe/Athens",
  JST: "Asia/Tokyo",
  KST: "Asia/Seoul",
  AEST: "Australia/Sydney",
  AEDT: "Australia/Sydney",
  AWST: "Australia/Perth",
  ACST: "Australia/Adelaide",
  ACDT: "Australia/Adelaide",
};

const getMappedTimeZone = (tz) => {
  if (!tz) return tz;
  return tzMapping[tz] || tz;
};

const formatDateTimeByTimezone = (date, timeZone) => {
  const mappedTz = getMappedTimeZone(timeZone);
  if (!date || !mappedTz || !moment.tz.zone(mappedTz)) return date;
  const m = moment(date);
  if (!m.isValid()) return date;
  return m.tz(mappedTz).format('YYYY-MM-DDTHH:mm:ss.SSS');
};

const adjustEventDateTime = (dateVal, timeVal, timeZone) => {
  const mappedTz = getMappedTimeZone(timeZone);
  if (!dateVal || !mappedTz || !moment.tz.zone(mappedTz)) {
    return { date: dateVal, time: timeVal };
  }
  try {
    const m = moment.utc(dateVal);
    if (!m.isValid()) return { date: dateVal, time: timeVal };

    // If dateVal has full UTC timestamp (non-zero time), convert UTC to target timezone
    if (m.format('HH:mm:ss') !== '00:00:00') {
      const tzMoment = m.tz(mappedTz);
      return {
        date: tzMoment.format('YYYY-MM-DDTHH:mm:ss.SSS') + 'Z',
        time: tzMoment.format('HH:mm')
      };
    }

    // If dateVal was stored at midnight, timeVal is already in local time
    const datePart = m.format('YYYY-MM-DD');
    return {
      date: `${datePart}T${timeVal || '00:00'}:00.000Z`,
      time: timeVal || '00:00'
    };
  } catch(e) {
    return { date: dateVal, time: timeVal };
  }
};

const getUlaanbaatarWeekendWindow = () => {
  const ubNow = moment.tz("Asia/Ulaanbaatar");
  const fridayStart = ubNow.clone().isoWeekday(5).hour(17).minute(0).second(0).millisecond(0);
  const mondayEnd = fridayStart.clone().add(3, "days").startOf("day");
  const nowDate = ubNow.toDate();
  const hasStartedWindow = ubNow.isSameOrAfter(fridayStart);

  return {
    ubNow: nowDate,
    fridayStart: fridayStart.toDate(),
    mondayEnd: mondayEnd.toDate(),
    startDateQuery: hasStartedWindow
      ? { $gt: nowDate, $lt: mondayEnd.toDate() }
      : { $gte: fridayStart.toDate(), $lt: mondayEnd.toDate() },
  };
};

module.exports = {
  formatDateTimeByTimezone,
  adjustEventDateTime,
  getMappedTimeZone,
  getUlaanbaatarWeekendWindow
};
