import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import type { BatchRow, OwnerApi, ProductStock } from '../api';
import { money, shortDate } from '../format';
import { C, R } from '../theme';
import { Badge, Card, ErrorBox, FadeIn, Loading, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';

type Tab = 'low' | 'out' | 'expiring' | 'expired';
type Row = { kind: 'product'; p: ProductStock } | { kind: 'batch'; b: BatchRow };

export function Stock({ api }: { api: OwnerApi }) {
  const [tab, setTab] = useState<Tab>('low');
  const q = useLoad(async (): Promise<Row[]> => {
    if (tab === 'low' || tab === 'out')
      return (await api.products(tab)).items.map((p) => ({ kind: 'product' as const, p }));
    return (await api.batches(tab)).items.map((b) => ({ kind: 'batch' as const, b }));
  }, [api, tab]);
  const rows = q.data ?? [];

  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => (r.kind === 'product' ? r.p.productId : r.b.batchId)}
      contentContainerStyle={st.page}
      refreshControl={<RefreshControl refreshing={q.busy && !!q.data} onRefresh={() => void q.reload()} tintColor={C.accent} />}
      ListHeaderComponent={
        <View style={{ gap: 14, marginBottom: 6 }}>
          <FadeIn>
            <T w="light" size={34}>
              Stock
            </T>
            <T color={C.muted}>What to reorder and what to take off the shelf.</T>
          </FadeIn>
          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              ['low', 'Low'],
              ['out', 'Out'],
              ['expiring', 'Expiring'],
              ['expired', 'Expired'],
            ]}
          />
          {q.error && !q.data && <ErrorBox message={q.error} onRetry={() => void q.reload()} />}
          {q.busy && !q.data && <Loading />}
          {q.data && rows.length === 0 && (
            <Card>
              <T color={C.muted}>Nothing here. 🎉</T>
            </Card>
          )}
        </View>
      }
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      renderItem={({ item, index }) => (
        <FadeIn delay={Math.min(index, 8) * 30}>
          {item.kind === 'product' ? <ProductCard p={item.p} /> : <BatchCard b={item.b} />}
        </FadeIn>
      )}
    />
  );
}

function ProductCard({ p }: { p: ProductStock }) {
  const pct = p.lowStockThresholdBase ? Math.min(1, p.sellableBase / p.lowStockThresholdBase) : 0;
  return (
    <Card style={st.card}>
      <View style={st.between}>
        <View style={{ flex: 1 }}>
          <T w="semibold" lines={2}>
            {p.productName}
          </T>
          {p.genericName && (
            <T size={12} color={C.subtle}>
              {p.genericName}
            </T>
          )}
        </View>
        <Badge tone={p.status === 'out' ? 'bad' : 'warn'}>{p.status === 'out' ? 'Out of stock' : 'Low'}</Badge>
      </View>
      <View style={st.track}>
        <View style={[st.fill, { width: `${Math.max(3, pct * 100)}%`, backgroundColor: p.status === 'out' ? C.bad : C.accent }]} />
      </View>
      <T size={12} color={C.muted}>
        {p.sellableBase.toLocaleString('en-US')} {p.baseUnitPlural} sellable
        {p.lowStockThresholdBase !== null ? ` · reorder at ${p.lowStockThresholdBase.toLocaleString('en-US')}` : ''}
      </T>
    </Card>
  );
}

function BatchCard({ b }: { b: BatchRow }) {
  const expired = b.status === 'expired';
  return (
    <Card style={st.card}>
      <View style={st.between}>
        <View style={{ flex: 1 }}>
          <T w="semibold" lines={2}>
            {b.productName}
          </T>
          <T size={12} color={C.subtle}>
            Batch {b.batchNo} · {b.onHandBase.toLocaleString('en-US')} {b.baseUnitPlural}
          </T>
        </View>
        <View style={[st.date, { backgroundColor: expired ? C.badSoft : C.warnSoft }]}>
          <T w="bold" size={15} color={expired ? C.bad : C.warn}>
            {shortDate(b.expiryDate)}
          </T>
          <T size={11} color={expired ? C.bad : C.warn}>
            {expired ? `${Math.abs(b.daysToExpiry)} d ago` : `in ${b.daysToExpiry} d`}
          </T>
        </View>
      </View>
      {b.valuePaisa !== null && (
        <T size={12} color={C.muted}>
          Value at cost {money(b.valuePaisa)}
        </T>
      )}
    </Card>
  );
}

const st = StyleSheet.create({
  page: { padding: 18, paddingTop: 54, paddingBottom: 130 },
  card: { gap: 10, padding: 16, borderRadius: R.md },
  between: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  track: { height: 8, borderRadius: 4, backgroundColor: C.canvas, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  date: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' },
});
