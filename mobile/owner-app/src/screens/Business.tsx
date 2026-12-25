import { ExportRecord } from '../ExportRecord';
import { useState } from 'react';
import {
  View,
  ScrollView,
  Pressable,
  TextInput,
  RefreshControl,
  Modal,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { OwnerApi, OwnerMe, DataStatus, TopMedicine, SeriesPoint } from '../api';
import {
  businessRange,
  sortedSuppliers,
  type Invoice,
  type InvoiceDetail,
  type Supplier,
  type Cashier,
  type Window,
} from '../business';
import { T, Card, Button, Loading, ErrorBox, Pill, Badge } from '../ui';
import { C, F } from '../theme';
import { Icon } from '../Icon';
import { money, shortDate, freshnessLabel } from '../format';
import { useLoad } from '../useLoad';

const periods: [Window, string][] = [
  ['today', 'Today'],
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['90d', '90 days'],
  ['month', 'This month'],
  ['year', 'This year'],
];
function Options<K extends string>({
  items,
  value,
  choose,
}: {
  items: [K, string][];
  value: K;
  choose: (value: K) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2 }}>
      {items.map(([id, label]) => (
        <Pill key={id} label={label} active={value === id} onPress={() => choose(id)} />
      ))}
    </View>
  );
}
function Pair({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <View style={s.row}>
      <T color={C.muted} style={s.fill}>
        {label}
      </T>
      <T w={emphasis ? 'bold' : 'medium'} style={{ maxWidth: '62%', textAlign: 'right' }}>
        {value}
      </T>
    </View>
  );
}
function Search({
  value,
  change,
  placeholder,
}: {
  value: string;
  change: (v: string) => void;
  placeholder: string;
}) {
  return (
    <View style={s.search}>
      <Icon name="search" color={C.subtle} size={18} />
      <TextInput
        style={s.input}
        accessibilityLabel={placeholder}
        placeholderTextColor={C.subtle}
        placeholder={placeholder}
        value={value}
        onChangeText={change}
        maxLength={60}
        autoCorrect={false}
      />
      {!!value && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={10}
          onPress={() => change('')}
        >
          <Icon name="x" size={18} />
        </Pressable>
      )}
    </View>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <Card>
      <T color={C.muted}>{text}</T>
    </Card>
  );
}

export function Reports({ api, me, initial }: { api: OwnerApi; me: OwnerMe; initial: Window }) {
  const [window, setWindow] = useState<Window>(initial);
  const [section, setSection] = useState<'trend' | 'rank' | 'team'>('trend');
  const { from, to } = businessRange(window);
  const options: [typeof section, string][] = [
    ['trend', 'Trends'],
    ['rank', 'Medicines'],
  ];
  if (me.features.cashierReports) options.push(['team', 'Cashiers']);
  return (
    <ScrollView contentContainerStyle={s.page}>
      <T size={30} w="semibold">
        Reports
      </T>
      <View
        style={{
          alignSelf: 'flex-start',
          backgroundColor: C.white,
          borderRadius: 26,
          maxWidth: '100%',
          padding: 3,
        }}
      >
        <Options items={options} value={section} choose={setSection} />
      </View>
      <Options items={periods} value={window} choose={setWindow} />
      <T color={C.subtle}>
        {from} – {to} · Pakistan time
      </T>
      <Report key={section + from + to} {...{ api, from, to, section, me }} />
    </ScrollView>
  );
}
type Rank = TopMedicine & { saleCount: number; returnedBase: number };
function Report({
  api,
  me,
  from,
  to,
  section,
}: {
  api: OwnerApi;
  me: OwnerMe;
  from: string;
  to: string;
  section: string;
}) {
  const [by, setBy] = useState<'revenue' | 'quantity'>('revenue');
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>(
    from === to ? 'day' : 'week',
  );
  const data = useLoad(async () => {
    const params = { from, to };
    if (section === 'team') {
      if (!me.features.cashierReports) throw Error('Cashier reporting is disabled.');
      return {
        type: 'team' as const,
        ...(await api.read<DataStatus & { items: Cashier[] }>('reports/cashiers', params)),
      };
    }
    if (section === 'rank')
      return {
        type: 'rank' as const,
        ...(await api.read<DataStatus & { items: Rank[] }>('reports/top-medicines', {
          ...params,
          limit: 20,
          by,
        })),
      };
    return {
      type: 'trend' as const,
      ...(await api.read<DataStatus & { points: SeriesPoint[] }>('reports/series', {
        ...params,
        granularity,
      })),
    };
  }, [api, me.features.cashierReports, section, from, to, by, granularity]);
  const d = data.data;
  return (
    <>
      {section === 'rank' && (
        <Options
          items={[
            ['revenue', 'By revenue'],
            ['quantity', 'By units'],
          ]}
          value={by}
          choose={setBy}
        />
      )}
      {section === 'trend' && (
        <Options
          items={[
            ['day', 'Daily'],
            ['week', 'Weekly'],
            ['month', 'Monthly'],
          ]}
          value={granularity}
          choose={setGranularity}
        />
      )}
      {data.error ? (
        <ErrorBox message={data.error} onRetry={data.reload} />
      ) : data.busy || !d ? (
        <Loading />
      ) : (
        <>
          <View style={s.row}>
            <View style={s.fill}>
              <Badge tone={freshnessLabel(d.freshness).tone}>
                {freshnessLabel(d.freshness).text}
              </Badge>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh report"
              hitSlop={12}
              onPress={data.reload}
            >
              <Icon name="refresh-cw" size={17} />
            </Pressable>
          </View>
          {d.problems?.map((msg, i) => (
            <T key={i} color={C.bad}>
              {msg}
            </T>
          ))}
          {d.type === 'trend' ? (
            <Trend points={d.points} />
          ) : d.type === 'rank' ? (
            <>
              <T w="semibold" size={19}>
                Top medicines
              </T>
              {!d.items.length && <Empty text="No medicines sold in this period." />}
              {d.items.map((v, i) => (
                <Card key={v.productId} style={s.stack}>
                  <View style={s.row}>
                    <T size={13} color={C.subtle}>
                      {String(i + 1).padStart(2, '0')}
                    </T>
                    <T w="semibold" size={16} style={s.fill}>
                      {v.productName}
                    </T>
                  </View>
                  <Pair
                    label={v.soldBase + ' ' + v.baseUnitPlural + ' sold'}
                    value={money(v.revenuePaisa)}
                    emphasis
                  />
                  <T color={C.subtle} size={13}>
                    {v.saleCount} sales · {v.returnedBase} units returned
                  </T>
                </Card>
              ))}
            </>
          ) : (
            <>
              <T w="semibold" size={19}>
                Cashier performance
              </T>
              {!d.items.length && <Empty text="No cashier sales in this period." />}
              {d.items.map((v) => (
                <Card key={v.cashierId} style={s.stack}>
                  <T w="semibold" size={17}>
                    {v.cashierName}
                  </T>
                  <Pair label="Gross sales" value={money(v.grossPaisa)} emphasis />
                  <Pair label="Receipts" value={String(v.salesCount)} />
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}
function Trend({ points }: { points: SeriesPoint[] }) {
  const [limit, setLimit] = useState(14);
  const max = Math.max(1, ...points.map((p) => Math.abs(p.netPaisa)));
  if (!points.length) return <Empty text="No sales for this period." />;
  return (
    <>
      <T size={19} w="semibold">
        Net sales by period
      </T>
      <Card style={{ paddingVertical: 4 }}>
        {[...points]
          .reverse()
          .slice(0, limit)
          .map((p) => (
            <View key={p.bucket} style={s.entry}>
              <Pair
                label={shortDate(p.bucket) + ' ' + p.bucket.slice(0, 4)}
                value={money(p.netPaisa)}
                emphasis
              />
              <View style={s.track}>
                <View
                  style={{
                    backgroundColor: p.netPaisa < 0 ? C.bad : C.ink,
                    width: ((100 * Math.abs(p.netPaisa)) / max + '%') as `${number}%`,
                    height: 6,
                    borderRadius: 6,
                  }}
                />
              </View>
              <T size={13} color={C.subtle}>
                {p.salesCount} sales · Gross {money(p.grossPaisa)} · Refunds{' '}
                {money(p.refundedPaisa)}
              </T>
            </View>
          ))}
        {points.length > limit && (
          <Button
            label="Show earlier periods"
            kind="ghost"
            onPress={() => setLimit((n) => n + 14)}
          />
        )}
      </Card>
    </>
  );
}

export function Purchasing({ api, initial }: { api: OwnerApi; initial: string }) {
  const [tab, setTab] = useState(initial === 'suppliers' ? 'suppliers' : 'purchases');
  const [window, setWindow] = useState<Window>('90d');
  const [search, setSearch] = useState('');
  const [spend, setSpend] = useState(true);
  const [page, setPage] = useState(1);
  const [id, setId] = useState('');
  const { from, to } = businessRange(window);
  const [q, setQ] = useState('');
  useDebounce(search, setQ);
  const data = useLoad(
    async () =>
      tab === 'suppliers'
        ? { type: 'suppliers' as const, ...(await api.read<{ items: Supplier[] }>('suppliers')) }
        : {
            type: 'invoices' as const,
            ...(await api.read<{
              items: Invoice[];
              totalCostPaisa: number;
              total: number;
              pageSize: number;
            }>('purchases', { from, to, q, page, pageSize: 20 })),
          },
    [api, tab, from, to, q, page],
  );
  const d = data.data;
  const suppliers = d?.type === 'suppliers' ? sortedSuppliers(d.items, search, spend) : [];
  const choose = (value: string) => {
    setSearch('');
    setQ('');
    setPage(1);
    setTab(value);
  };
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.page}
      refreshControl={<RefreshControl refreshing={data.busy && !!d} onRefresh={data.reload} />}
    >
      <T size={30} w="semibold">
        Purchasing
      </T>
      <Options
        items={[
          ['purchases', 'Invoices'],
          ['suppliers', 'Suppliers'],
        ]}
        value={tab}
        choose={choose}
      />
      {tab === 'purchases' ? (
        <Options
          items={periods}
          value={window}
          choose={(v) => {
            setWindow(v);
            setPage(1);
          }}
        />
      ) : (
        <Options
          items={[
            ['cost', 'Highest spend'],
            ['name', 'Name'],
          ]}
          value={spend ? 'cost' : 'name'}
          choose={(v) => setSpend(v === 'cost')}
        />
      )}
      <Search
        value={search}
        change={(v) => {
          setSearch(v);
          setPage(1);
        }}
        placeholder={tab === 'suppliers' ? 'Supplier or phone' : 'Invoice or supplier'}
      />
      {data.error ? (
        <ErrorBox message={data.error} onRetry={data.reload} />
      ) : !d || data.busy || (tab === 'purchases' && q !== search) ? (
        <Loading />
      ) : d.type === 'suppliers' ? (
        <>
          <T color={C.subtle}>{suppliers.length} suppliers · All recorded purchases</T>
          {!suppliers.length && <Empty text="No matching suppliers." />}
          {suppliers.map((v) => (
            <Pressable
              accessibilityRole="button"
              key={v.id}
              onPress={() => {
                choose('purchases');
                setWindow('year');
                setSearch(v.name.slice(0, 60));
                setQ(v.name.slice(0, 60));
              }}
            >
              <Card style={s.stack}>
                <View style={s.row}>
                  <T w="semibold" size={18} style={s.fill}>
                    {v.name}
                  </T>
                  <Icon name="chevron-right" />
                </View>
                {!v.isActive && <Badge tone="warn">Inactive</Badge>}
                <Pair
                  label={v.purchaseCount + (v.purchaseCount === 1 ? ' invoice' : ' invoices')}
                  value={money(v.totalCostPaisa)}
                  emphasis
                />
                <T size={13} color={C.muted}>
                  {v.phone ?? 'No phone'} · Last order{' '}
                  {v.lastPurchaseAt
                    ? new Date(Date.parse(v.lastPurchaseAt) + 18000000).toISOString().slice(0, 10)
                    : '—'}
                </T>
                <T size={13} w="medium">
                  View matching invoices this year
                </T>
              </Card>
            </Pressable>
          ))}
        </>
      ) : (
        <>
          <Card style={{ backgroundColor: C.night, gap: 7 }}>
            <T color="#D4D4D4">
              {d.total} {d.total === 1 ? 'invoice' : 'invoices'} · {from} – {to}
            </T>
            <T w="semibold" size={27} color={C.white}>
              {money(d.totalCostPaisa)}
            </T>
            <T color="#D4D4D4">Recorded purchase cost</T>
          </Card>
          {!d.items.length && <Empty text="No invoices match these dates and search." />}
          {d.items.map((v) => (
            <Pressable key={v.id} accessibilityRole="button" onPress={() => setId(v.id)}>
              <Card style={s.stack}>
                <View style={s.row}>
                  <T w="semibold" size={17} style={s.fill}>
                    {v.supplierName}
                  </T>
                  <Icon name="chevron-right" size={17} />
                </View>
                <Pair label={v.supplierInvoiceNo} value={money(v.totalCostPaisa)} emphasis />
                <T color={C.subtle} size={13}>
                  {v.invoiceDate} · {v.lineCount} lines
                </T>
              </Card>
            </Pressable>
          ))}
          {d.total > d.pageSize && (
            <View style={s.row}>
              {page > 1 && (
                <Button label="Previous" kind="ghost" onPress={() => setPage(page - 1)} />
              )}
              <T>Page {page}</T>
              {page * d.pageSize < d.total && (
                <Button label="Next" onPress={() => setPage(page + 1)} />
              )}
            </View>
          )}
        </>
      )}
      {!!id && <InvoiceSheet api={api} id={id} close={() => setId('')} />}
    </ScrollView>
  );
}
function InvoiceSheet({ api, id, close }: { api: OwnerApi; id: string; close: () => void }) {
  const {
    data: d,
    error,
    reload,
  } = useLoad(() => api.read<InvoiceDetail>('purchases/' + encodeURIComponent(id)), [api, id]);
  return (
    <Modal visible onRequestClose={close} animationType="slide">
      <SafeAreaView style={{ flex: 1, backgroundColor: C.canvas }}>
        <ScrollView contentContainerStyle={s.page}>
          <View style={s.row}>
            <T w="semibold" size={24} style={s.fill}>
              Invoice {d?.supplierInvoiceNo}
            </T>
            <Button label="Done" kind="ghost" onPress={close} />
          </View>
          {error ? (
            <ErrorBox message={error} onRetry={reload} />
          ) : !d ? (
            <Loading />
          ) : (
            <>
              <Card style={s.stack}>
                <T size={20} w="semibold">
                  {d.supplierName}
                </T>
                <Pair label={d.invoiceDate} value={money(d.totalCostPaisa)} emphasis />
                {!!d.notes && <T color={C.muted}>{d.notes}</T>}
              </Card>
              <ExportRecord record={d} />
              {d.lines.map((l) => (
                <Card key={l.lineNo} style={s.stack}>
                  <T w="semibold" size={16}>
                    {l.productName}
                  </T>
                  <Pair
                    label={l.quantity + ' ' + (l.unitLabel ?? '') + ' × ' + money(l.unitCostPaisa)}
                    value={money(l.lineCostPaisa)}
                    emphasis
                  />
                  <T color={C.subtle}>
                    Batch {l.batchNo} · Expiry {l.expiryDate ?? 'Unknown'}
                  </T>
                </Card>
              ))}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
import { useEffect } from 'react';
function useDebounce(input: string, set: (v: string) => void) {
  useEffect(() => {
    const t = setTimeout(() => set(input), 300);
    return () => clearTimeout(t);
  }, [input, set]);
}
const s = StyleSheet.create({
  page: { padding: 18, gap: 13, paddingBottom: 40 },
  stack: { gap: 10 },
  fill: { flex: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 9 },
  entry: { gap: 9, borderBottomWidth: 1, borderColor: C.line, paddingVertical: 16 },
  track: { borderRadius: 6, height: 6, backgroundColor: C.accentSoft },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    gap: 10,
  },
  input: { fontFamily: F.regular, fontSize: 16, color: C.ink, flex: 1, minHeight: 48 },
});
