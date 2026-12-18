/**
 * Keşif / montaj planı: tarih ve isteğe bağlı saat. Aynı iş ve türde tek aktif plan: yeniden kaydetmek mevcut planı
 * günceller (erteleme dahil), mükerrer plan açmaz. Tamamla ve iptal planı kapatır; iş durumu ve finans değişmez.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chips';
import { DateField } from '../../components/ui/DateField';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar } from '../../components/ui/Header';
import { TextField } from '../../components/ui/TextField';
import { cancelEvent, completeEvent, planEvent, type JobEventRow } from '../../database/repositories/schedule';
import { getJobDetail } from '../../database/repositories/views';
import { useAction } from '../../database/useAction';
import { useDbQuery } from '../../database/useDbQuery';
import { addDays, formatDateWithWeekday, type DayKey } from '../../domain/dates/dates';
import { EVENT_KIND_LABEL, parseTimeInput, type EventKind } from '../../domain/schedule/schedule';
import { useToday } from '../../hooks/useToday';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { usePreferences } from '../../store/preferences';
import { space } from '../../theme/tokens';
import { goBack } from '../../navigation/goBack';

const QUICK_TIMES = ['09:00', '10:30', '13:00', '15:30'];

function Form({ jobId, kind, title, active, today }: { jobId: string; kind: EventKind; title: string; active: JobEventRow | null; today: DayKey }) {
  const { run, pending } = useAction();
  const showToast = usePreferences((s) => s.showToast);
  const label = EVENT_KIND_LABEL[kind];
  const [day, setDay] = useState<DayKey | null>(active?.day ?? today);
  const [timeText, setTimeText] = useState(active?.time ?? '');
  const [note, setNote] = useState(active?.note ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const time = timeText.trim() ? parseTimeInput(timeText) : null;
  const timeError = timeText.trim() && !time ? 'Saati 09:30 biçiminde girin veya boş bırakın.' : null;
  const dirty = day !== (active?.day ?? today) || timeText !== (active?.time ?? '') || note !== (active?.note ?? '');
  const allowLeave = useUnsavedGuard(dirty && !pending);

  const done = (text: string) => {
    allowLeave();
    goBack({ pathname: '/job/[id]', params: { id: jobId } });
    showToast({ text });
  };
  const save = async () => {
    setSubmitted(true);
    setError(null);
    if (!day || timeError) return;
    const r = await run((ctx) => planEvent(ctx, { jobId, kind, day, time, note }));
    if (!r.ok) return r.code === 'BUSY' ? undefined : setError(r.message);
    done(`${label} ${r.value.rescheduled ? 'güncellendi' : 'planlandı'} · ${formatDateWithWeekday(day)}${time ? ` ${time}` : ''}`);
  };
  const close = async (to: 'done' | 'cancel') => {
    if (!active) return;
    const r = await run((ctx) => (to === 'done' ? completeEvent(ctx, active.id) : cancelEvent(ctx, active.id)));
    if (!r.ok) return r.code === 'BUSY' ? undefined : setError(r.message);
    done(to === 'done' ? `${label} tamamlandı` : `${label} planı iptal edildi`);
  };

  return (
    <FormLayout nav={<NavBar title={`${label} planı`} />} footer={
        <View style={{ flex: 1 }}>
          <Button label={active ? 'Planı güncelle' : `${label} planla`} icon="calendar" size="lg" loading={pending} onPress={() => void save()} />
        </View>
      }>
      <View style={{ gap: 2 }}>
        <AppText variant="title3" weight="bold">
          {title}
        </AppText>
        <AppText variant="subhead" tone="secondary">
          {kind === 'kesif' ? 'Keşif: yerinde ölçü ve görüşme.' : 'Montaj: kurulum günü.'} Termin (teslim) ve ödeme vadesinden ayrıdır.
        </AppText>
      </View>
      <DateField label="Tarih" value={day} onChange={setDay} clearable={false} />
      {active ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
          <Chip label="Yarına ertele" onPress={() => setDay(addDays(active.day > today ? active.day : today, 1))} />
          <Chip label="1 hafta ertele" onPress={() => setDay(addDays(active.day > today ? active.day : today, 7))} />
        </View>
      ) : null}
      <TextField label="Saat (isteğe bağlı)" value={timeText} onChangeText={setTimeText} placeholder="ör. 09:30" keyboardType="numbers-and-punctuation" maxLength={5} error={submitted || timeText.length >= 4 ? timeError : null} hint="Saat bilinmiyorsa boş bırakın; plan “saat yok” olarak görünür." />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {QUICK_TIMES.map((t) => (
          <Chip key={t} label={t} selected={time === t} onPress={() => setTimeText(t)} />
        ))}
      </View>
      <TextField label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={200} placeholder="ör. Kapı kodu 1234, servis asansörü" />
      {active ? (
        <View style={{ gap: space[2], marginTop: space[2] }}>
          <Button variant="secondary" icon="check" label={`${label} tamamlandı`} onPress={() => void close('done')} />
          <Button variant="ghost" icon="x" label="Planı iptal et" onPress={() => void close('cancel')} />
          <AppText variant="footnote" tone="tertiary">
            Tamamlamak veya iptal etmek iş durumunu, borcu ve tahsilatları değiştirmez.
          </AppText>
        </View>
      ) : null}
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormLayout>
  );
}

export function PlanScreen({ jobId, kind }: { jobId: string; kind: EventKind }) {
  const { day: today } = useToday();
  const q = useDbQuery((ctx) => getJobDetail(ctx, jobId, today), `plan:${jobId}:${kind}`);
  if (q.status !== 'ready' || !q.data) {
    return <FormLayout nav={<NavBar title="Plan" />}>{q.status === 'loading' ? null : <EmptyState icon="alert-circle" title="İş bulunamadı" />}</FormLayout>;
  }
  if (q.data.job.status === 'iptal') {
    return (
      <FormLayout nav={<NavBar title="Plan" />}>
        <EmptyState icon="slash" title="İş iptal edildi" body="İptal edilen iş için keşif veya montaj planlanmaz." />
      </FormLayout>
    );
  }
  const active = q.data.events.find((e) => e.kind === kind && e.status === 'planned') ?? null;
  return <Form key={active?.id ?? 'new'} jobId={jobId} kind={kind} title={q.data.job.title} active={active} today={today} />;
}
