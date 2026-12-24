import { Text } from 'react-native';
import glyphs from './feather.json';
import { C } from './theme';
export type IconName = keyof typeof glyphs;
export function Icon({
  name,
  size = 20,
  color = C.ink,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return (
    <Text
      accessible={false}
      allowFontScaling={false}
      style={{ fontFamily: 'Feather', fontSize: size, color, lineHeight: size + 4 }}
    >
      {String.fromCharCode(glyphs[name])}
    </Text>
  );
}
