import React, { useEffect, useRef } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { RootState, AppDispatch } from '../../store';
import { CanvasRenderer } from '../../engine/CanvasRenderer';
import { SceneComponent } from '../../types';

export const Canvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { components, scene } = useSelector((state: RootState) => state.builder);
  const dispatch = useDispatch<AppDispatch>();

  useEffect(() => {
    if (!canvasRef.current) return;

    const renderer = new CanvasRenderer(canvasRef.current, {
      getState: () => ({
        components: {
          byId: components.byId,
          allIds: components.allIds,
        },
        scene,
      }),
      // These would be implemented based on the actual Redux store structure
      dispatch: (action: any) => dispatch(action),
      getState: () => ({
        builder: {
          components: {
            byId: components.byId,
            allIds: components.allIds,
          },
          scene,
        },
      }),
    });

    // Handle resize
    const handleResize = () => {
      if (canvasRef.current) {
        renderer.app.renderer.resize(
          canvasRef.current.clientWidth,
          canvasRef.current.clientHeight
        );
      }
    };

    window.addEventListener('resize', handleResize);
    handleResize(); // Initial resize

    return () => {
      window.removeEventListener('resize', handleResize);
      renderer.destroy();
    };
  }, [components, scene, dispatch]);

  return (
    <div className="canvas-container" style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} />
    </div>
  );
};