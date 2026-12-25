import { ReminderBell } from './Notifications';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import type { OwnerApi, OwnerMe, Overview, SeriesPoint } from '../api';
import { freshnessLabel, greeting, karachiToday, rangeOf, shortDate } from '../format';
import type { RangeId } from '../format';
import { C, R } from '../theme';
import { Badge, Card, ErrorBox, FadeIn, GradientCard, Loading, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';
import { amount, average, chartScale, comparison, measures, total } from './HomeData';
import type { Measure } from './HomeData';

type Open = (screen: string) => void;
const count = (n: number) => n.toLocaleString('en-US');
const dates = (a: string, b: string) =>
  a === b ? shortDate(a) : shortDate(a) + ' – ' + shortDate(b);

export function Home({
  api,
  me,
  open,
  range,
  setRange,
}: {
  api: OwnerApi;
  me: OwnerMe;
  open: Open;
  range: RangeId;
  setRange: (r: RangeId) => void;
}) {
  const today = karachiToday();
  const q = useLoad(async () => {
    const period = rangeOf(range, today);
    const { from, to, prevFrom, prevTo } = period;
    const [cur, prev] = await Promise.all([api.overview(from, to), api.overview(prevFrom, prevTo)]);
    const [top, history] = await Promise.all([
      api.topMedicines(from, to),
      range === 'today'
        ? api.read<{ points: SeriesPoint[] }>('reports/series', {
            from: rangeOf('7d', to).prevFrom,
            to,
            granularity: 'day',
          })
        : Promise.resolve({ points: cur.daily }),
    ]);
    return { cur, prev, range, top: top.items, points: history.points };
  }, [api, range, today]);
  // Keep the last good snapshot on refresh, never under a different period label.
  const d = q.data?.range === range && q.data.cur.range.to === today ? q.data : null;
  const cur = d?.cur;
  const fresh = cur && freshnessLabel(cur.freshness);
  const [expanded, setExpanded] = useState(false);
  const reload = () => void q.reload();

  return (
    <ScrollView
      contentContainerStyle={[s.page, { paddingTop: 16, paddingBottom: 28 }]}
      refreshControl={
        <RefreshControl refreshing={q.busy && !!d} onRefresh={reload} tintColor={C.accent} />
      }
    >
      <FadeIn style={s.between}>
        <View style={s.flex}>
          <T color={C.muted} lines={1}>
            {greeting()}, {me.account.displayName.trim().split(' ')[0]}
          </T>
          <T w="light" size={34}>
            Overview
          </T>
        </View>
        <ReminderBell api={api} me={me} onPress={() => open('notifications')} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open account"
          onPress={() => open('account')}
          style={s.avatar}
        >
          <T w="bold" size={19} color={C.accentInk}>
            {me.account.displayName.trim().slice(0, 1).toUpperCase()}
          </T>
        </Pressable>
      </FadeIn>
      <Segmented<RangeId>
        value={range}
        onChange={setRange}
        options={[
          ['today', 'Today'],
          ['7d', '7 days'],
          ['30d', '30 days'],
        ]}
      />
      {!d && q.busy && <Loading />}
      {q.error && (
        <ErrorBox
          message={d ? 'Showing the last successful update. ' + q.error : q.error}
          onRetry={reload}
        />
      )}
      {d && cur && fresh && (
        <>
          <View style={s.wrap}>
            <Badge tone={q.error ? 'warn' : fresh.tone}>
              {q.error ? 'Refresh failed' : fresh.text}
            </Badge>
            <T size={12} color={C.muted}>
              {dates(cur.range.from, cur.range.to)} · PKT
            </T>
          </View>
          {(cur.freshness.status !== 'receiving' || cur.problems.length > 0) && (
            <Card
              style={{
                backgroundColor: cur.freshness.status === 'inconsistent' ? C.badSoft : C.warnSoft,
                gap: 6,
              }}
            >
              <T w="semibold">{cur.freshness.detail}</T>
              {cur.problems.map((p, i) => (
                <T key={i} size={13} color={C.bad}>
                  {p}
                </T>
              ))}
            </Card>
          )}
          <Trend key={range} cur={cur} prev={d.prev} points={d.points} today={range === 'today'} />
          <View style={s.grid}>
            <Pressable accessibilityRole="button" onPress={() => open('sales')} style={s.tile}>
              <GradientCard kind="lavender" style={s.fill}>
                <View style={s.between}>
                  <Icon name="shopping-bag" size={19} />
                  <T w="medium" color={C.muted}>
                    Sales ›
                  </T>
                </View>
                <T w="bold" size={24}>
                  {count(cur.sales.count)}
                </T>
                <T size={12} color={C.muted}>
                  Average bill
                </T>
                <T w="semibold">{average(cur.sales.grossPaisa, cur.sales.count)}</T>
              </GradientCard>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => open('returns')} style={s.tile}>
              <GradientCard kind="mint" style={s.fill}>
                <View style={s.between}>
                  <Icon name="rotate-ccw" size={19} />
                  <T w="medium" color={C.muted}>
                    Returns ›
                  </T>
                </View>
                <T w="bold" size={24}>
                  {count(cur.returns.count)}
                </T>
                <T size={12} color={C.muted}>
                  {count(cur.returns.refundCount)} refunds
                </T>
                <T w="semibold">{amount(cur.returns.refundedPaisa)}</T>
              </GradientCard>
            </Pressable>
          </View>
          <Card style={s.group}>
            <View style={s.between}>
              <T w="semibold" size={19}>
                Cash flow
              </T>
              <Action label="Reports" onPress={() => open('reports')} />
            </View>
            <Line name="Cash received" value={amount(cur.cash.receivedPaisa)} />
            <Line name="Cash refunded" value={amount(cur.cash.refundedPaisa)} />
            <Line name="Net cash" value={amount(cur.cash.netPaisa)} strong />
            <T size={12} color={C.muted}>
              Previous period · {amount(d.prev.cash.netPaisa)}
            </T>
          </Card>
          <Stock report={cur} open={open} />
          <Pressable
            onPress={() => open('demands')}
            accessibilityRole="button"
            accessibilityLabel="Prepare supplier demand"
          >
            <Card style={s.between}>
              <Icon name="clipboard" />
              <View style={s.flex}>
                <T w="semibold" size={17}>
                  Supplier demands
                </T>
                <T color={C.subtle} size={13}>
                  Prepare a request or review saved lists
                </T>
              </View>
              <Icon name="chevron-right" />
            </Card>
          </Pressable>
          <Card style={s.group}>
            <View style={s.between}>
              <T w="semibold" size={19}>
                Top medicines
              </T>
              <Action label="Reports" onPress={() => open('reports')} />
            </View>
            <T size={12} color={C.muted}>
              Ranked by gross revenue · {dates(cur.range.from, cur.range.to)}
            </T>
            {!d.top.length && <T color={C.muted}>No medicines sold in this period.</T>}
            {d.top.slice(0, expanded ? d.top.length : 3).map((item, i) => (
              <View key={item.productId} style={[s.between, s.divider]}>
                <View style={s.rank}>
                  <T color={C.accentInk} w="bold">
                    {i + 1}
                  </T>
                </View>
                <View style={s.flex}>
                  <T w="semibold">{item.productName}</T>
                  <T color={C.muted} size={12}>
                    {count(item.soldBase)} {item.baseUnitPlural}
                  </T>
                </View>
                <T style={s.value} w="semibold">
                  {amount(item.revenuePaisa)}
                </T>
              </View>
            ))}
            {d.top.length > 3 && (
              <Action
                label={expanded ? 'Show first three' : 'Show all ' + d.top.length}
                onPress={() => setExpanded(!expanded)}
              />
            )}
          </Card>
        </>
      )}
      <View style={s.wrap}>
        <Action label="Purchases" onPress={() => open('purchases')} />
        <Action label="Suppliers" onPress={() => open('suppliers')} />
        <Action label="Refresh" onPress={reload} />
      </View>
    </ScrollView>
  );
}

function Trend({
  cur,
  prev,
  points,
  today,
}: {
  cur: Overview;
  prev: Overview;
  points: SeriesPoint[];
  today: boolean;
}) {
  const [metric, setMetric] = useState<Measure>('netPaisa');
  const [selected, setSelected] = useState<string | null>(null);
  const current = total(cur, metric),
    prior = total(prev, metric);
  const bars = chartScale(points, metric);
  const selectedIndex = points.findIndex((x) => x.bucket === selected);
  const index = selectedIndex < 0 ? points.length - 1 : selectedIndex;
  const point = points[index];
  const subtitle = dates(prev.range.from, prev.range.to);
  return (
    <GradientCard kind="night" style={s.group}>
      <View style={s.wrap}>
        {(Object.keys(measures) as Measure[]).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: key === metric }}
            onPress={() => setMetric(key)}
            style={[s.metric, key === metric && s.active]}
          >
            <T size={12} w="semibold" color={key === metric ? C.night : C.white}>
              {measures[key]}
            </T>
          </Pressable>
        ))}
      </View>
      <T color={C.white} w="semibold" size={Math.abs(current) >= 1000000000 ? 25 : 33}>
        {amount(current)}
      </T>
      <T size={13} color="#E7E5E4">
        {comparison(current, prior)} · {amount(prior)} on {subtitle}
      </T>
      {point && (
        <>
          <T size={12} color="#D6D3D1">
            {today ? 'Last 14 days' : 'Daily trend'} · Select a day to inspect it
          </T>
          <View style={s.plot}>
            {points.map((p, i) => {
              const b = bars[i]!;
              const active = p.bucket === point.bucket;
              const negative = p[metric] < 0;
              return (
                <Pressable
                  key={p.bucket}
                  onPress={() => setSelected(p.bucket)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={
                    shortDate(p.bucket) + ', ' + measures[metric] + ', ' + amount(p[metric])
                  }
                  style={[s.column, active && s.selected]}
                >
                  <View style={[s.axis, { top: (b.baseline + '%') as `${number}%` }]} />
                  {b.height > 0 && (
                    <View
                      style={[
                        s.bar,
                        {
                          top: (b.top + '%') as `${number}%`,
                          height: (b.height + '%') as `${number}%`,
                          backgroundColor: negative ? '#FFA999' : active ? '#FFFFFF' : '#AAA9A8',
                        },
                      ]}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
          <View style={s.between}>
            <T color="#D6D3D1" size={11}>
              {shortDate(points[0]!.bucket)}
            </T>
            <T color="#D6D3D1" size={11}>
              {shortDate(points[points.length - 1]!.bucket)}
            </T>
          </View>
          <View style={[s.between, s.inspect]}>
            <Pressable
              accessibilityLabel="Previous day"
              accessibilityRole="button"
              disabled={index <= 0}
              style={s.arrow}
              onPress={() => setSelected(points[index - 1]!.bucket)}
            >
              <Icon name="chevron-left" color={index <= 0 ? C.subtle : C.white} />
            </Pressable>
            <View style={s.flex}>
              <T color={C.white} w="semibold">
                {shortDate(point.bucket)} · {count(point.salesCount)} bills
              </T>
              <T color="#D6D3D1" size={12}>
                {measures[metric]}
              </T>
            </View>
            <T color={C.white} w="bold" style={s.value}>
              {amount(point[metric])}
            </T>
            <Pressable
              accessibilityLabel="Next day"
              accessibilityRole="button"
              disabled={index >= points.length - 1}
              style={s.arrow}
              onPress={() => setSelected(points[index + 1]!.bucket)}
            >
              <Icon name="chevron-right" color={index >= points.length - 1 ? C.subtle : C.white} />
            </Pressable>
          </View>
        </>
      )}
    </GradientCard>
  );
}

function Stock({ report, open }: { report: Overview; open: Open }) {
  const { stock, valuation } = report;
  const missing = (valuation as { unvaluedBatches?: number }).unvaluedBatches;
  const alerts: Array<[string, string, number, 'bad' | 'warn']> = [
    ['out', 'Out of stock', stock.outOfStockProducts, 'bad'],
    ['low', 'Low stock', stock.lowStockProducts, 'warn'],
    ['expiring', 'Expiring in 90 days', stock.expiringBatches, 'warn'],
    ['expired', 'Expired with stock', stock.expiredBatchesWithStock, 'bad'],
    ['held', 'Held return lots', stock.quarantineHeldLots, 'warn'],
  ];
  return (
    <Card style={s.group}>
      <View style={s.between}>
        <T size={19} w="semibold">
          Stock today
        </T>
        <Action label="Inventory" onPress={() => open('stock')} />
      </View>
      <T size={12} color={C.muted}>
        {count(stock.productsWithSellableStock)} medicines · {count(stock.sellableBatches)} sellable
        batches
      </T>
      {alerts.map(([target, label, n, tone]) => (
        <Pressable
          key={target}
          accessibilityRole="button"
          onPress={() => open(target)}
          style={[s.touch, s.between, s.divider]}
        >
          <T w="medium" style={s.flex}>
            {label}
          </T>
          <Badge tone={n ? tone : 'ok'}>{count(n)}</Badge>
          <Icon name="chevron-right" size={18} color={C.subtle} />
        </Pressable>
      ))}
      <T w="semibold" size={16}>
        Inventory at cost
      </T>
      <Line name="Sellable" value={amount(valuation.sellablePaisa)} strong />
      <Line name="Expired" value={amount(valuation.expiredPaisa)} />
      <Line name="Disabled" value={amount(valuation.disabledPaisa)} />
      {!!missing && (
        <T size={12} color={C.warn}>
          {missing} batches excluded because costs are missing.
        </T>
      )}
    </Card>
  );
}

function Line({ name, value, strong = false }: { name: string; value: string; strong?: boolean }) {
  return (
    <View style={s.between}>
      <T style={s.flex} color={C.muted}>
        {name}
      </T>
      <T style={s.value} w={strong ? 'bold' : 'medium'} color={strong ? C.accentInk : C.ink}>
        {value}
      </T>
    </View>
  );
}

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={s.touch}>
      <T w="semibold" color={C.accentInk} size={13}>
        {label} ›
      </T>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 18, gap: 14, width: '100%', maxWidth: 820, alignSelf: 'center' },
  group: { gap: 10 },
  flex: { flex: 1 },
  value: { flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  avatar: {
    backgroundColor: C.accentSoft,
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexGrow: 1, flexBasis: 134 },
  fill: { flex: 1, gap: 6, padding: 15 },
  metric: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8, borderRadius: R.pill },
  active: { backgroundColor: C.white },
  plot: { flexDirection: 'row', height: 100, paddingVertical: 3 },
  column: { flex: 1, minWidth: 2, position: 'relative' },
  selected: { backgroundColor: '#393733', borderRadius: 6 },
  axis: { position: 'absolute', height: 1, left: 0, right: 0, backgroundColor: '#78716C' },
  bar: { position: 'absolute', left: 1, right: 1, borderRadius: 4, minHeight: 1 },
  inspect: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#57534E' },
  rank: {
    backgroundColor: C.accentSoft,
    borderRadius: 10,
    width: 27,
    height: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { borderTopColor: C.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  arrow: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  touch: { minHeight: 44, justifyContent: 'center' },
});
