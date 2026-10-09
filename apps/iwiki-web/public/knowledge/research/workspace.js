(() => {
  'use strict';
  const zonedParts = (now, timezone) => {
    if (typeof timezone !== 'string' || !timezone || !Number.isFinite(now.getTime())) return null;
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(now).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
      return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
    } catch { return null; }
  };
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
  const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const addDays = (value, days) => {
    const date = new Date(`${value}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const escapeIcal = value => String(value ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const icalTime = value => value.replace(/[-:]/g, '') + '00';
  function meetingOccurrenceInRange(meeting, now = new Date()) {
    const local = zonedParts(now, meeting.timezone);
    if (!local || !validDate(meeting.validUntil) || (meeting.validFrom && !validDate(meeting.validFrom))
      || !validTime(meeting.startTime) || !validTime(meeting.endTime) || meeting.endTime <= meeting.startTime
      || !Number.isInteger(meeting.weekday) || meeting.weekday < 1 || meeting.weekday > 7
      || meeting.status === 'inactive') return null;
    const first = meeting.validFrom && meeting.validFrom > local.date ? meeting.validFrom : local.date;
    const weekday = new Date(`${first}T12:00:00Z`).getUTCDay();
    let occurrence = addDays(first, (meeting.weekday % 7 - weekday + 7) % 7);
    if (occurrence === local.date && meeting.startTime <= local.time) occurrence = addDays(occurrence, 7);
    return occurrence <= meeting.validUntil && (!meeting.validFrom || occurrence >= meeting.validFrom) ? occurrence : null;
  }
  function meetingIcs(meeting, now = new Date()) {
    const occurrence = meetingOccurrenceInRange(meeting, now);
    if (!occurrence) return null;
    const description = [meeting.topic, meeting.joinNote, meeting.audienceNote, meeting.meetingCode ? `会议号：${meeting.meetingCode}` : ''].filter(Boolean).join('\n');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iWiki//Research Meetings//ZH-CN', 'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT', `UID:${escapeIcal(meeting.id)}-${occurrence.replace(/-/g, '')}@iwiki`,
      `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
      `DTSTART;TZID=${meeting.timezone}:${icalTime(occurrence + 'T' + meeting.startTime)}`,
      `DTEND;TZID=${meeting.timezone}:${icalTime(occurrence + 'T' + meeting.endTime)}`,
      `SUMMARY:${escapeIcal(meeting.topic || meeting.subgroupName || meeting.group.name)}`, `DESCRIPTION:${escapeIcal(description)}`];
    if (meeting.location) lines.push(`LOCATION:${escapeIcal(meeting.location)}`);
    if (/^https?:\/\//i.test(meeting.joinUrl || '')) lines.push(`URL:${escapeIcal(meeting.joinUrl)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR', ''); return lines.join('\r\n');
  }
  function downloadText(filename, content, type = 'text/calendar;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a'); link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); return content;
  }
  function guardSubmit(button, action) {
    if (!(button instanceof HTMLButtonElement) || button.disabled) return Promise.resolve(false);
    button.disabled = true;
    return Promise.resolve().then(action).then(() => true).catch(error => { button.disabled = false; throw error; });
  }
  window.ResearchWorkspace = { meetingOccurrenceInRange, meetingIcs, downloadText, guardSubmit };
})();
