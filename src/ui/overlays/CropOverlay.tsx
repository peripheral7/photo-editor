// 자르기 틀 — 임시 부품(2차에서 채운다: 귀 · 변 손잡이, 안쪽 끌어 옮기기, 삼등분선, 비율 고정). 이 파일 이름 · 내보내는 이름(CropOverlay)은 그대로 둔다.
//
// props: 없음. 도구가 'crop' 일 때 보기 창의 .viewport-overlay 안에 놓인다(창을 가득 덮는 자리, pointer-events: none)
//   → 잡을 요소에만 pointer-events: auto. 그 요소에서 시작한 포인터는 보기 창이 끌기 · 확대로 쓰지 않는다(휠 확대는 그대로 된다)
// 좌표   const map = useViewMap()  (viewMath.ts)
//        틀(CropRect, 기울인 좌표계) → 화면: map.tiltedToScreen({ x: crop.x, y: crop.y })
//        포인터 → 기울인 좌표계: map.screenToTilted(map.fromClient(e))
//        자르기 도구에서는 화면용 기하의 crop 이 그림 전체(rotatedBounds)라 기울어진 그림이 통째로 보인다
// 읽기   useValue<Geometry>('geometry') · map.oriented(W · H) · core/geometry 의 cropInside · fitCrop · aspectValue
// 쓰기   끄는 중 editor().setValue('geometry.crop', rect) → 놓으면 editor().commit(label)
import { useValue } from '../../state'
import type { CropRect } from '../../core/types'
import { useViewMap } from '../viewMath'

export function CropOverlay() {
  const crop = useValue<CropRect>('geometry.crop')
  const map = useViewMap()
  const a = map.tiltedToScreen({ x: crop.x, y: crop.y })
  const b = map.tiltedToScreen({ x: crop.x + crop.w, y: crop.y + crop.h })
  return <div className="crop-frame" style={{ left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }} />
}
