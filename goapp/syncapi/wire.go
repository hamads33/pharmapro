package syncapi

import (
	"bytes"
	"encoding/json"
	"math/big"
	"strconv"
	"strings"
	"unicode/utf8"
)

const maxSafeInteger = 1<<53 - 1

// JSON.parse can round an out-of-contract fractional paisa amount to an integer.
// Work from the original token, allowing integral decimals and exponents without
// floating-point conversion. Bound exponent work before parsing a rational.
func integer(n json.Number) (int64, bool) {
	if i, err := n.Int64(); err == nil {
		return i, i >= -maxSafeInteger && i <= maxSafeInteger
	}
	s := n.String()
	if len(s) > 64 {
		return 0, false
	}
	if j := strings.IndexAny(s, "eE"); j >= 0 {
		power, err := strconv.Atoi(s[j+1:])
		if err != nil || power < -64 || power > 64 {
			return 0, false
		}
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || !r.IsInt() || !r.Num().IsInt64() {
		return 0, false
	}
	i := r.Num().Int64()
	return i, i >= -maxSafeInteger && i <= maxSafeInteger
}

// PostgreSQL text/jsonb cannot represent NUL. encoding/json silently replaces
// isolated UTF-16 surrogates with U+FFFD, which would alter the payload hash.
func validText(raw []byte) bool {
	if !utf8.Valid(raw) {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] != '\\' {
			continue
		}
		i++
		if i >= len(raw) {
			return false
		}
		if raw[i] != 'u' {
			continue
		}
		if i+5 > len(raw) {
			return false
		}
		n, err := strconv.ParseUint(string(raw[i+1:i+5]), 16, 16)
		if err != nil || n == 0 {
			return false
		}
		i += 4
		if n < 0xd800 || n > 0xdfff {
			continue
		}
		if n >= 0xdc00 || i+7 > len(raw) || raw[i+1] != '\\' || raw[i+2] != 'u' {
			return false
		}
		low, err := strconv.ParseUint(string(raw[i+3:i+7]), 16, 16)
		if err != nil || low < 0xdc00 || low > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}

// Read at most the allowlisted number of scalar values. Nested or duplicate
// fields are never meaningful in a synchronized row. Do not materialize them.
func (e *event) decodeRow(s *spec) string {
	if !validText(e.Data) {
		return "invalid row text"
	}
	dec := json.NewDecoder(bytes.NewReader(e.Data))
	dec.UseNumber()
	token, err := dec.Token()
	if err != nil || token != json.Delim('{') {
		return "invalid row data"
	}
	e.row = make(object, len(s.Columns))
	for dec.More() {
		k, err := dec.Token()
		name, ok := k.(string)
		if err != nil || !ok {
			return "invalid column name"
		}
		typ, ok := s.Columns[name]
		if !ok {
			return "unknown column"
		}
		if _, duplicate := e.row[name]; duplicate {
			return "duplicate column " + name
		}
		value, err := dec.Token()
		if err != nil {
			return "invalid column " + name
		}
		if value == nil && strings.HasSuffix(typ, "?") {
			e.row[name] = nil
		} else if strings.HasPrefix(typ, "int") {
			n, ok := value.(json.Number)
			if !ok {
				return "invalid integer " + name
			}
			i, ok := integer(n)
			if !ok {
				return "invalid integer " + name
			}
			e.row[name] = i
		} else {
			text, ok := value.(string)
			if !ok {
				return "invalid text " + name
			}
			e.row[name] = text
		}
	}
	if _, err = dec.Token(); err != nil || dec.InputOffset() != int64(len(e.Data)) {
		return "invalid row data"
	}
	if len(e.row) != len(s.Columns) {
		return "invalid column count"
	}
	return ""
}

// A two MiB array of empty objects must not allocate hundreds of thousands
// of event structs before the 500-event contract limit is checked.
type eventList []event

func (events *eventList) UnmarshalJSON(raw []byte) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	token, err := dec.Token()
	if err != nil || token != json.Delim('[') {
		return invalid
	}
	*events = nil
	for dec.More() {
		if len(*events) >= 500 {
			return invalid
		}
		var e event
		if err := fields(dec, map[string]any{
			"seq": &e.Seq, "eventId": &e.EventID, "table": &e.Table, "op": &e.Op,
			"key": &e.Key, "origin": &e.Origin, "createdAt": &e.CreatedAt, "data": &e.Data,
		}); err != nil {
			return invalid
		}
		*events = append(*events, e)
	}
	_, err = dec.Token()
	return err
}

// Unlike decoding a Go struct, keys are case sensitive on the TypeScript wire.
// Ignore unknown extension fields, but never allow two values for one field.
func fields(dec *json.Decoder, known map[string]any) error {
	token, err := dec.Token()
	if err != nil || token != json.Delim('{') {
		return invalid
	}
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok {
			return invalid
		}
		dst, ok := known[name]
		if !ok {
			var ignored json.RawMessage
			if dec.Decode(&ignored) != nil {
				return invalid
			}
			continue
		}
		if dst == nil || dec.Decode(dst) != nil {
			return invalid
		}
		known[name] = nil
	}
	_, err = dec.Token()
	return err
}

func decodeFields(raw []byte, known map[string]any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if err := fields(dec, known); err != nil {
		return err
	}
	if len(bytes.TrimSpace(raw[dec.InputOffset():])) != 0 {
		return invalid
	}
	return nil
}
