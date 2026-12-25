import { ExportRecord } from '../ExportRecord';
import { Icon } from '../Icon';
import { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import type { OwnerApi, Page, SaleRow } from '../api';
import { freshnessLabel, karachiToday, money, rangeOf, shortDate, timeOf } from '../format';
import type { RangeId } from '../format';
import { C, F, R } from '../theme';
import { Badge, Button, Card, ErrorBox, GradientCard, Loading, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';

type Tab = 'sales' | 'returns' | 'held';
type Target = { kind: 'sales' | 'returns'; id: string };
type ReturnRow = {
  id: string;
  returnNo: string;
  businessDate: string;
  createdAt: string;
  originalReceiptNo: string;
  saleId: string;
  kind: 'refund' | 'inventory_only';
  reasonCode: string;
  reasonNote: string;
  refundPaisa: number;
  lineCount: number;
};
type Lot = {
  lotId: string;
  returnId: string;
  returnNo: string;
  productName: string;
  baseUnitPlural: string;
  batchNo: string;
  expiryDate: string;
  quantityBase: number;
  heldBase: number;
  condition: string;
  serialized: boolean;
  createdAt: string;
  dispositions: Array<{ decision: string; quantityBase: number; note: string; decidedAt: string }>;
};
type Line = {
  lineNo: number;
  productName: string;
  unitLabel: string;
  quantity: number;
  baseQuantity: number;
  baseUnitPlural: string;
  unitPricePaisa: number;
  batches: Array<{ batchNo: string; expiryDate: string; quantityBase: number }>;
};
export type Sale = SaleRow & {
  subtotalPaisa: number;
  tenderedPaisa: number;
  changePaisa: number;
  lines: Array<Line & { lineTotalPaisa: number; returnedQuantity: number; serials: string[] }>;
  payments: Array<{
    method: string;
    amountPaisa: number;
    receivedAt: string;
    tenderedPaisa: number;
    changePaisa: number;
  }>;
  returns: Array<Pick<ReturnRow, 'id' | 'returnNo' | 'businessDate' | 'kind' | 'refundPaisa'>>;
};
export type Refund = ReturnRow & {
  lines: Array<Line & { refundPaisa: number; condition: string; stockAction: string }>;
  quarantine: Lot[];
};
type RecordRow = SaleRow | ReturnRow | Lot;
type Results = Page<RecordRow> & {
  totals?: { count: number; grossPaisa: number };
  refundedPaisa?: number;
};
const readable = (code: string) => code.replace(/_/g, ' ');
const stamp = (at: string) => shortDate(karachiToday(new Date(at))) + ' · ' + timeOf(at);
const refundText = (r: Pick<ReturnRow, 'kind' | 'refundPaisa'>) =>
  r.kind === 'refund' ? money(r.refundPaisa) + ' refunded' : 'Stock only · no refund';
const titles = { sales: 'Sales', returns: 'Returns', held: 'Returned stock' };

export function Sales({
  api,
  initial = 'sales',
  range,
  setRange,
}: {
  api: OwnerApi;
  initial?: string;
  range: RangeId;
  setRange: (r: RangeId) => void;
}) {
  const [tab, setTab] = useState<Tab>(
    initial === 'returns' || initial === 'held' ? initial : 'sales',
  );

  const [filter, setFilter] = useState<'held' | 'all'>('held');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [trail, setTrail] = useState<Target[]>([]);
  const list = useRef<FlatList<RecordRow>>(null);
  const today = karachiToday();
  const period = rangeOf(range, today);
  const key = JSON.stringify([tab, range, today, q, page, filter]);
  const target = trail[trail.length - 1];
  const open = (next: Target) =>
    setTrail((prev) => {
      const seen = prev.findIndex((x) => x.kind === next.kind && x.id === next.id);
      return seen === -1 ? [...prev, next] : prev.slice(0, seen + 1);
    });
  const back = () => setTrail((prev) => prev.slice(0, -1));
  function switchTab(next: Tab) {
    setTab(next);
    setPage(1);
    setQuery('');
    setQ('');
    setTrail([]);
  }
  useEffect(() => {
    switchTab(initial === 'returns' || initial === 'held' ? initial : 'sales');
  }, [initial]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  const load = useLoad(async () => {
    const paging = { page, pageSize: 25 };
    const result =
      tab === 'held'
        ? await api.read<Results>('quarantine', { ...paging, filter })
        : await api.read<Results>(tab, { ...paging, from: period.from, to: period.to, q });
    return { key, result };
  }, [api, key]);
  const pending = q !== query.trim();
  const data = !pending && load.data?.key === key ? load.data.result : null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const fresh = data?.freshness ? freshnessLabel(data.freshness) : null;
  function go(n: number) {
    list.current?.scrollToOffset({ offset: 0, animated: false });
    setPage(n);
  }
  return (
    <>
      <FlatList<RecordRow>
        ref={list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={data?.items ?? []}
        keyExtractor={(item) => ('lotId' in item ? item.lotId : item.id)}
        contentContainerStyle={st.page}
        refreshControl={
          <RefreshControl
            refreshing={load.busy && !!data}
            onRefresh={() => void load.reload()}
            tintColor={C.accent}
          />
        }
        ListHeaderComponent={
          <View style={st.stack}>
            <T w="light" size={33}>
              {titles[tab]}
            </T>
            <Segmented<Tab>
              value={tab}
              options={[
                ['sales', 'Sales'],
                ['returns', 'Returns'],
                ['held', 'Held stock'],
              ]}
              onChange={switchTab}
            />
            {tab === 'held' ? (
              <>
                <T color={C.muted}>
                  Returned medicine stays outside sellable stock until a decision is recorded at the
                  pharmacy.
                </T>
                <Segmented<'held' | 'all'>
                  value={filter}
                  options={[
                    ['held', 'Still held'],
                    ['all', 'All decisions'],
                  ]}
                  onChange={(value) => {
                    setFilter(value);
                    setPage(1);
                  }}
                />
              </>
            ) : (
              <>
                <Segmented<RangeId>
                  value={range}
                  options={[
                    ['today', 'Today'],
                    ['7d', '7 days'],
                    ['30d', '30 days'],
                  ]}
                  onChange={(value) => {
                    setRange(value);
                    setPage(1);
                  }}
                />
                <TextInput
                  accessibilityLabel={
                    tab === 'sales' ? 'Search receipt number' : 'Search return or receipt number'
                  }
                  placeholder={
                    tab === 'sales' ? 'Search receipt number' : 'Return or receipt number'
                  }
                  placeholderTextColor={C.subtle}
                  value={query}
                  onChangeText={setQuery}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={100}
                  returnKeyType="search"
                  style={st.search}
                />
              </>
            )}
            {data && (
              <GradientCard kind={tab === 'returns' ? 'peach' : 'mint'} style={st.summary}>
                <T w="medium" color={C.muted}>
                  {tab === 'held'
                    ? filter === 'held'
                      ? 'Lots still held'
                      : 'Returned lots'
                    : tab === 'sales'
                      ? 'Gross sales'
                      : 'Cash refunded'}
                </T>
                <T size={28} w="semibold">
                  {tab === 'held'
                    ? data.total.toLocaleString('en-US')
                    : tab === 'sales'
                      ? data.totals
                        ? money(data.totals.grossPaisa)
                        : '—'
                      : data.refundedPaisa != null
                        ? money(data.refundedPaisa)
                        : '—'}
                </T>
                {tab !== 'held' && (
                  <T size={13}>
                    {data.total.toLocaleString('en-US')} {tab === 'sales' ? 'receipts' : 'returns'}{' '}
                    · {shortDate(period.from)}
                    {period.from !== period.to ? ' – ' + shortDate(period.to) : ''} · PKT
                  </T>
                )}
                {fresh && (
                  <View style={st.wrap}>
                    <Badge tone={fresh.tone}>{fresh.text}</Badge>
                  </View>
                )}
                {data.problems?.map((problem, i) => (
                  <T key={i} color={C.bad}>
                    {problem}
                  </T>
                ))}
              </GradientCard>
            )}
            {!pending && load.error && (
              <ErrorBox message={load.error} onRetry={() => void load.reload()} />
            )}
            {(pending || (load.busy && !data)) && <Loading />}
            {data && data.items.length === 0 && (
              <Card>
                <T color={C.muted}>
                  {q
                    ? 'No matching records in this period.'
                    : tab === 'held'
                      ? 'No returned lots in this view.'
                      : 'No records in this period.'}
                </T>
              </Card>
            )}
          </View>
        }
        renderItem={({ item }) => <RecordCard item={item} open={open} />}
        ListFooterComponent={
          data && (pages > 1 || page > 1) ? (
            <View style={st.between}>
              {page > 1 ? (
                <Button kind="ghost" label="Previous" onPress={() => go(page - 1)} />
              ) : (
                <View />
              )}
              <T w="medium">
                {page} / {pages}
              </T>
              {page < pages ? <Button label="Next" onPress={() => go(page + 1)} /> : <View />}
            </View>
          ) : null
        }
      />
      {target && (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={back}>
          <View style={st.sheet}>
            <View style={st.between}>
              <Button kind="ghost" label={trail.length > 1 ? '‹ Back' : 'Close'} onPress={back} />
              <T size={16} w="semibold">
                {target.kind === 'sales' ? 'Receipt' : 'Return details'}
              </T>
              {trail.length > 1 ? (
                <Button kind="ghost" label="Close" onPress={() => setTrail([])} />
              ) : (
                <View style={{ width: 54 }} />
              )}
            </View>
            <Drill key={target.kind + target.id} api={api} target={target} open={open} />
          </View>
        </Modal>
      )}
    </>
  );
}

type Open = (target: Target) => void;
function RecordCard({ item, open }: { item: RecordRow; open: Open }) {
  const held = 'lotId' in item;
  const sale = 'receiptNo' in item;
  const label = held ? item.productName : sale ? item.receiptNo : item.returnNo;
  const target: Target = held
    ? { kind: 'returns', id: item.returnId }
    : { kind: sale ? 'sales' : 'returns', id: item.id };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Open ' + label}
      onPress={() => open(target)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Card style={st.line}>
        <View style={st.between}>
          <T w="semibold" size={16} style={st.flex}>
            {label}
          </T>
          <T w="semibold">
            {held
              ? item.heldBase + ' ' + item.baseUnitPlural
              : sale
                ? money(item.totalPaisa)
                : item.kind === 'refund'
                  ? money(item.refundPaisa)
                  : 'No refund'}
          </T>
          <Icon name="chevron-right" size={18} color={C.accentInk} />
        </View>
        {held ? (
          <>
            <T color={C.muted}>
              {item.returnNo} · Batch {item.batchNo} · {readable(item.condition)}
            </T>
            <LotInfo lot={item} />
          </>
        ) : (
          <>
            <T color={C.muted} size={13}>
              {shortDate(item.businessDate)} · {timeOf(sale ? item.completedAt : item.createdAt)} ·{' '}
              {item.lineCount} lines{sale && item.cashierName ? ' · ' + item.cashierName : ''}
            </T>
            {sale ? (
              item.returnCount > 0 && (
                <View style={st.wrap}>
                  <Badge tone="warn">
                    {item.returnCount} returned · {money(item.refundedPaisa)} refunded
                  </Badge>
                </View>
              )
            ) : (
              <T color={C.accentInk}>
                {item.originalReceiptNo} · {readable(item.reasonCode)}
              </T>
            )}
          </>
        )}
      </Card>
    </Pressable>
  );
}
function LotInfo({ lot }: { lot: Lot }) {
  return (
    <>
      <T size={12} color={C.subtle}>
        Expiry {lot.expiryDate} · {lot.quantityBase} originally held
        {lot.serialized ? ' · Serialized' : ''}
      </T>
      {lot.dispositions.map((d, i) => (
        <T size={13} key={i} color={C.muted}>
          {stamp(d.decidedAt)} · {readable(d.decision)} · {d.quantityBase} {lot.baseUnitPlural}
          {d.note ? ' · ' + d.note : ''}
        </T>
      ))}
    </>
  );
}
function Amount({ title, value }: { title: string; value: number }) {
  return (
    <View style={st.between}>
      <T color={C.muted}>{title}</T>
      <T w="semibold">{money(value)}</T>
    </View>
  );
}
function Drill({ api, target, open }: { api: OwnerApi; target: Target; open: Open }) {
  const load = useLoad(
    () => api.read<Sale | Refund>(target.kind + '/' + encodeURIComponent(target.id)),
    [api, target.kind, target.id],
  );
  const d = load.data;
  if (load.error) return <ErrorBox message={load.error} onRetry={() => void load.reload()} />;
  if (!d) return <Loading />;
  if (d.id !== target.id || 'receiptNo' in d !== (target.kind === 'sales'))
    return (
      <ErrorBox
        message="This record does not match the selected receipt."
        onRetry={() => void load.reload()}
      />
    );
  const sale = 'receiptNo' in d;
  return (
    <ScrollView contentContainerStyle={st.detail}>
      <GradientCard kind="night" style={st.summary}>
        <T color={C.white} w="semibold" size={18}>
          {sale ? d.receiptNo : d.returnNo}
        </T>
        <T color={C.white} w="light" size={30}>
          {sale ? money(d.totalPaisa) : refundText(d)}
        </T>
        <T color={C.white} size={13}>
          {d.businessDate} · {timeOf(sale ? d.completedAt : d.createdAt)} PKT
          {sale && d.cashierName ? ' · ' + d.cashierName : ''}
        </T>
      </GradientCard>
      <ExportRecord record={d} />
      {!sale && (
        <Card style={st.line}>
          <T w="semibold">{readable(d.reasonCode)}</T>
          {!!d.reasonNote && <T>{d.reasonNote}</T>}
          <Button
            label={'Original receipt · ' + d.originalReceiptNo}
            kind="ghost"
            onPress={() => open({ kind: 'sales', id: d.saleId })}
          />
        </Card>
      )}
      <T w="semibold" size={17}>
        Items · {d.lines.length}
      </T>
      {d.lines.map((line) => (
        <Card key={line.lineNo} style={st.line}>
          <T w="semibold" size={16}>
            {line.productName}
          </T>
          <Amount
            title={line.quantity + ' ' + line.unitLabel + ' × ' + money(line.unitPricePaisa)}
            value={'lineTotalPaisa' in line ? line.lineTotalPaisa : line.refundPaisa}
          />
          <T color={C.muted} size={13}>
            {line.baseQuantity} {line.baseUnitPlural}
          </T>
          {line.batches.map((b, i) => (
            <T key={i} color={C.subtle} size={13}>
              Batch {b.batchNo} · {b.quantityBase} · Exp {b.expiryDate}
            </T>
          ))}
          {'serials' in line ? (
            <>
              {line.serials.length > 0 && <T>Serials · {line.serials.join(', ')}</T>}
              {line.returnedQuantity > 0 && (
                <T color={C.warn}>Returned · {line.returnedQuantity}</T>
              )}
            </>
          ) : (
            <T color={C.warn}>
              {readable(line.condition)} · {readable(line.stockAction)}
            </T>
          )}
        </Card>
      ))}
      {sale ? (
        <>
          <Card style={st.stack}>
            <Amount title="Subtotal" value={d.subtotalPaisa} />
            <Amount title="Receipt total" value={d.totalPaisa} />
            <Amount title="Tendered" value={d.tenderedPaisa} />
            <Amount title="Change" value={d.changePaisa} />
            {d.payments.map((p, i) => (
              <Amount
                key={i}
                title={readable(p.method) + ' · ' + timeOf(p.receivedAt)}
                value={p.amountPaisa}
              />
            ))}
            <Amount title="Cash refunded" value={d.refundedPaisa} />
          </Card>
          {d.returns.length > 0 && (
            <T w="semibold" size={17}>
              Linked returns
            </T>
          )}
          {d.returns.map((r) => (
            <Button
              key={r.id}
              kind="ghost"
              label={r.returnNo + ' · ' + refundText(r)}
              onPress={() => open({ kind: 'returns', id: r.id })}
            />
          ))}
        </>
      ) : (
        <>
          {d.quarantine.length > 0 && (
            <T w="semibold" size={17}>
              Returned stock
            </T>
          )}
          {d.quarantine.map((lot) => (
            <Card key={lot.lotId} style={st.line}>
              <T w="semibold">
                {lot.productName} · {lot.batchNo}
              </T>
              <T>
                {lot.heldBase} {lot.baseUnitPlural} held · {readable(lot.condition)}
              </T>
              <LotInfo lot={lot} />
            </Card>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { padding: 18, paddingTop: 16, paddingBottom: 130, gap: 12 },
  search: {
    height: 48,
    borderRadius: R.pill,
    backgroundColor: C.surface,
    paddingHorizontal: 18,
    fontFamily: F.medium,
    fontSize: 15,
    color: C.ink,
  },
  stack: { gap: 12 },
  line: { gap: 7, padding: 16, borderRadius: R.md },
  summary: { gap: 7, padding: 18 },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 9,
    flexWrap: 'wrap',
  },
  wrap: { alignItems: 'flex-start' },
  flex: { flex: 1 },
  sheet: { flex: 1, backgroundColor: C.canvas, paddingTop: 28, paddingHorizontal: 16 },
  detail: { gap: 12, paddingTop: 12, paddingBottom: 64 },
});
