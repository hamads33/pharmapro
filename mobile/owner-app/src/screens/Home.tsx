import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import type { OwnerApi, OwnerMe } from '../api';
import {
  change,
  compactMoney,
  freshnessLabel,
  greeting,
  karachiToday,
  money,
  rangeOf,
  shortDate,
} from '../format';
import type { RangeId } from '../format';
import { C, R } from '../theme';
import { Badge, Bars, Card, ErrorBox, FadeIn, GradientCard, Loading, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';

export function Home({ api, me, onOpenStock }: { api: OwnerApi; me: OwnerMe; onOpenStock: () => void }) {
  const [range, setRange] = useState<RangeId>('30d');
  const q = useLoad(async () => {
    const r = rangeOf(range, karachiToday());
    const [cur, prev, top] = await Promise.all([
      api.overview(r.from, r.to),
      api.overview(r.prevFrom, r.prevTo),
      api.topMedicines(r.from, r.to),
    ]);
    // A one-day range still shows the last 14 days in the chart.
    const chart = range === 'today' ? await api.overview(rangeOf('7d', r.to).prevFrom, r.to) : cur;
    return { cur, prev, top: top.items, chart: chart.daily };
  }, [api, range]);

  const d = q.data;
  const delta = d ? change(d.cur.netSalesPaisa, d.prev.netSalesPaisa) : null;
  const fresh = d ? freshnessLabel(d.cur.freshness) : null;

  return (
    <ScrollView
      contentContainerStyle={st.page}
      refreshControl={<RefreshControl refreshing={q.busy && !!d} onRefresh={() => void q.reload()} tintColor={C.accent} />}
    >
      <FadeIn>
        <T size={14} color={C.muted}>
          {greeting()}, {me.account.displayName.split(' ')[0]}
        </T>
        <T w="light" size={34}>
          Overview
        </T>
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
      {q.error && !d && <ErrorBox message={q.error} onRetry={() => void q.reload()} />}
      {d && (
        <>
          {fresh && (
            <FadeIn delay={40}>
              <Badge tone={fresh.tone}>{fresh.text}</Badge>
            </FadeIn>
          )}
          <FadeIn delay={80}>
            <GradientCard kind="night" style={{ borderRadius: R.xl, padding: 22 }}>
              <T size={13} color="#B9B9CC">
                Net sales
              </T>
              <T w="semibold" size={38} color={C.white} style={{ marginTop: 4 }}>
                {money(d.cur.netSalesPaisa)}
              </T>
              <View style={st.row}>
                {delta !== null && (
                  <View style={[st.delta, { backgroundColor: delta >= 0 ? '#1F3D2C' : '#47201D' }]}>
                    <T w="semibold" size={12} color={delta >= 0 ? '#7FE0A6' : '#FF9C8F'}>
                      {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%
                    </T>
                  </View>
                )}
                <T size={12} color="#B9B9CC">
                  vs previous {range === 'today' ? 'day' : range === '7d' ? '7 days' : '30 days'}
                </T>
              </View>
              <View style={{ marginTop: 18 }}>
                <BarsOnDark
                  values={d.chart.map((p) => p.netPaisa)}
                  labels={d.chart.length ? [shortDate(d.chart[0]!.bucket), shortDate(d.chart[d.chart.length - 1]!.bucket)] : []}
                />
              </View>
            </GradientCard>
          </FadeIn>
          <FadeIn delay={140} style={st.grid}>
            <GradientCard kind="lavender" style={st.tile}>
              <T size={12} color="#2E2463">
                Bills
              </T>
              <T w="semibold" size={26} color={C.night}>
                {d.cur.sales.count.toLocaleString('en-US')}
              </T>
              <T size={12} color="#2E2463">
                Avg {d.cur.sales.count ? compactMoney(Math.round(d.cur.sales.grossPaisa / d.cur.sales.count)) : 'Rs 0'}
              </T>
            </GradientCard>
            <GradientCard kind="mint" style={st.tile}>
              <T size={12} color="#0F4A33">
                Cash in drawer
              </T>
              <T w="semibold" size={26} color={C.night}>
                {compactMoney(d.cur.cash.netPaisa)}
              </T>
              <T size={12} color="#0F4A33">
                after refunds
              </T>
            </GradientCard>
            <GradientCard kind="peach" style={st.tile}>
              <T size={12} color="#5A2B10">
                Returns
              </T>
              <T w="semibold" size={26} color={C.night}>
                {d.cur.returns.count}
              </T>
              <T size={12} color="#5A2B10">
                {compactMoney(d.cur.returns.refundedPaisa)} refunded
              </T>
            </GradientCard>
            <Card style={st.tile}>
              <T size={12} color={C.muted}>
                Stock value
              </T>
              <T w="semibold" size={26}>
                {compactMoney(d.cur.valuation.sellablePaisa)}
              </T>
              <T size={12} color={C.muted}>
                at cost, sellable
              </T>
            </Card>
          </FadeIn>
          <FadeIn delay={200}>
            <Card style={{ gap: 12 }}>
              <T w="semibold" size={16}>
                Needs attention
              </T>
              <Alert label="Out of stock" n={d.cur.stock.outOfStockProducts} tone="bad" onPress={onOpenStock} />
              <Alert label="Low stock" n={d.cur.stock.lowStockProducts} tone="warn" onPress={onOpenStock} />
              <Alert label="Batches expiring soon" n={d.cur.stock.expiringBatches} tone="warn" onPress={onOpenStock} />
              <Alert label="Expired batches still on shelf" n={d.cur.stock.expiredBatchesWithStock} tone="bad" onPress={onOpenStock} />
            </Card>
          </FadeIn>
          <FadeIn delay={260}>
            <Card style={{ gap: 4 }}>
              <T w="semibold" size={16} style={{ marginBottom: 8 }}>
                Best sellers
              </T>
              {d.top.length === 0 && <T color={C.muted}>No sales in this period.</T>}
              {d.top.map((m, i) => (
                <View key={m.productId} style={[st.between, st.listRow, i > 0 && st.divider]}>
                  <View style={st.rowGap}>
                    <View style={st.rank}>
                      <T w="semibold" size={12} color={C.accentInk}>
                        {i + 1}
                      </T>
                    </View>
                    <View style={{ flexShrink: 1 }}>
                      <T w="medium" lines={1}>
                        {m.productName}
                      </T>
                      <T size={12} color={C.subtle}>
                        {m.soldBase.toLocaleString('en-US')} {m.baseUnitPlural}
                      </T>
                    </View>
                  </View>
                  <T w="semibold">{compactMoney(m.revenuePaisa)}</T>
                </View>
              ))}
            </Card>
          </FadeIn>
          {d.cur.problems.length > 0 && (
            <Card style={{ backgroundColor: C.badSoft }}>
              <T w="semibold" color={C.bad}>
                Figures need checking
              </T>
              <T size={13} color={C.bad}>
                {d.cur.problems.join(' · ')}
              </T>
            </Card>
          )}
        </>
      )}
    </ScrollView>
  );
}

function BarsOnDark({ values, labels }: { values: number[]; labels: string[] }) {
  return (
    <View>
      <Bars values={values} height={90} />
      <View style={st.between}>
        <T size={11} color="#8A8AA3">
          {labels[0]}
        </T>
        <T size={11} color="#8A8AA3">
          {labels[1]}
        </T>
      </View>
    </View>
  );
}

function Alert({ label, n, tone, onPress }: { label: string; n: number; tone: 'warn' | 'bad'; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${n}`}
      disabled={!n}
      onPress={onPress}
      style={({ pressed }) => [st.between, { opacity: pressed ? 0.6 : 1 }]}
    >
      <T color={n ? C.ink : C.subtle} style={{ flexShrink: 1 }} lines={1}>
        {label}
      </T>
      {n ? (
        <View style={st.rowGap}>
          <Badge tone={tone}>{n.toLocaleString('en-US')}</Badge>
          <T w="semibold" size={18} color={C.subtle}>
            ›
          </T>
        </View>
      ) : (
        <Badge tone="ok">None</Badge>
      )}
    </Pressable>
  );
}

const st = StyleSheet.create({
  page: { padding: 18, paddingTop: 54, paddingBottom: 130, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  delta: { borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: '47.9%', minHeight: 116, justifyContent: 'space-between', padding: 16 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  listRow: { paddingVertical: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  rank: { width: 30, height: 30, borderRadius: 10, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
});
