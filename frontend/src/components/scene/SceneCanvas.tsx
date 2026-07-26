/* eslint-disable react/no-unknown-property */

import { useRef, useMemo } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Text3D, Center } from "@react-three/drei";
import * as THREE from "three";
import { EffectComposer, Bloom, Noise } from "@react-three/postprocessing";

interface ShaderArgs {
  uniforms: {
    uProgress: { value: number };
    uTime: { value: number };
    uColor2: { value: THREE.Color };
  };
  vertexShader: string;
  fragmentShader: string;
  transparent: boolean;
  side: typeof THREE.DoubleSide;
}

interface FloatData {
  position: [number, number, number];
  rotation: [number, number, number];
  rotSpeed: [number, number, number];
  speed: number;
  scale: number;
}

export default function SceneCanvas({ progress }: { progress: number }) {
  return (
    <Canvas camera={{ position: [0, 0, 6], fov: 40 }}>
      <ambientLight intensity={0.4} />
      <directionalLight position={[10, 10, 10]} intensity={1.5} color="#ffffff" />
      <pointLight position={[-10, -10, -10]} intensity={1} color="#10B981" />
      <Rig />
      <FloatingElements pillCount={50} padCount={18} />
      <LiquidText progress={progress} />
      <EffectComposer disableNormalPass>
        <Bloom luminanceThreshold={0.5} mipmapBlur intensity={0.8} />
        <Noise opacity={0.03} />
      </EffectComposer>
    </Canvas>
  );
}

function LiquidText({ progress }: { progress: number }) {
  const materialRef = useRef<THREE.ShaderMaterial>(null!);
  const { viewport } = useThree();

  const responsiveScale = useMemo(() => {
    const textWidth = 6.0;
    return Math.min(1, (viewport.width * 0.72) / textWidth);
  }, [viewport.width]);

  const shaderArgs = useMemo<ShaderArgs>(
    () => ({
      uniforms: {
        uProgress: { value: 0 },
        uTime: { value: 0 },
        uColor2: { value: new THREE.Color("#1D4ED8").multiplyScalar(1.4) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vPosition;
        varying vec3 vNormal;
        void main() {
          vUv = uv;
          vPosition = position;
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uProgress;
        uniform float uTime;
        uniform vec3 uColor2;

        varying vec2 vUv;
        varying vec3 vPosition;
        varying vec3 vNormal;

        void main() {
          vec3 lightDir = normalize(vec3(0.5, 1.0, 1.0));
          float diffuse = max(dot(vNormal, lightDir), 0.0);
          float ambient = 0.35;
          float lighting = ambient + (diffuse * 0.65);

          float yOffset = vPosition.y + 0.5;
          float wave = sin(vPosition.x * 6.0 + uTime * 4.0) * 0.06;
          float fillLine = uProgress + wave;
          float fill = step(yOffset, fillLine);

          float edge = 1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0)));
          float shadowStrength = edge * 0.6;

          vec3 emptyColor = vec3(0.0);
          float emptyAlpha = shadowStrength * 0.5;

          vec3 filledColor = uColor2 * lighting;
          float filledAlpha = 1.0;

          vec3 finalColor = mix(emptyColor, filledColor, fill);
          float finalAlpha = mix(emptyAlpha, filledAlpha, fill);

          gl_FragColor = vec4(finalColor, finalAlpha);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
    }),
    [],
  );

  useFrame((state) => {
    if (materialRef.current) {
      materialRef.current.uniforms.uTime.value = state.clock.elapsedTime;
      materialRef.current.uniforms.uProgress.value = THREE.MathUtils.lerp(
        materialRef.current.uniforms.uProgress.value as number,
        progress / 100,
        0.05,
      );
    }
  });

  return (
    <group scale={[responsiveScale, responsiveScale, responsiveScale]}>
      <Center>
        <Text3D
          font="/fredoka.json"
          size={1.2}
          height={0.01}
          curveSegments={32}
          bevelEnabled={false}
        >
          pharmy
          <shaderMaterial ref={materialRef} args={[shaderArgs]} />
        </Text3D>
      </Center>
    </group>
  );
}

function PrescriptionPad() {
  return (
    <group>
      <mesh position={[0, 0, 0]}>
        <boxGeometry args={[0.7, 0.95, 0.04]} />
        <meshStandardMaterial color="#ffffff" roughness={0.2} />
      </mesh>
      <mesh position={[0, 0.38, 0.01]}>
        <boxGeometry args={[0.7, 0.18, 0.05]} />
        <meshStandardMaterial color="#10B981" emissive="#10B981" emissiveIntensity={0.3} />
      </mesh>
      <mesh position={[-0.18, 0.1, 0.03]}>
        <boxGeometry args={[0.12, 0.04, 0.02]} />
        <meshStandardMaterial color="#1D4ED8" />
      </mesh>
      <mesh position={[-0.18, 0.1, 0.03]}>
        <boxGeometry args={[0.04, 0.12, 0.02]} />
        <meshStandardMaterial color="#1D4ED8" />
      </mesh>
      <mesh position={[0.08, 0.12, 0.03]}>
        <boxGeometry args={[0.3, 0.03, 0.02]} />
        <meshStandardMaterial color="#94a3b8" />
      </mesh>
      <mesh position={[0, -0.08, 0.03]}>
        <boxGeometry args={[0.5, 0.03, 0.02]} />
        <meshStandardMaterial color="#cbd5e1" />
      </mesh>
      <mesh position={[0, -0.22, 0.03]}>
        <boxGeometry args={[0.5, 0.03, 0.02]} />
        <meshStandardMaterial color="#cbd5e1" />
      </mesh>
    </group>
  );
}

function FloatingElements({
  pillCount = 50,
  padCount = 18,
}: {
  pillCount?: number;
  padCount?: number;
}) {
  const pillsGroup = useRef<THREE.Group>(null!);
  const padsGroup = useRef<THREE.Group>(null!);

  const pills = useMemo<FloatData[]>(() => {
    return new Array(pillCount).fill(null).map(() => ({
      position: [
        THREE.MathUtils.randFloatSpread(15),
        THREE.MathUtils.randFloatSpread(10) - 5,
        THREE.MathUtils.randFloatSpread(8) - 4,
      ] as [number, number, number],
      rotation: [Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI] as [
        number,
        number,
        number,
      ],
      rotSpeed: [
        THREE.MathUtils.randFloat(-0.02, 0.02),
        THREE.MathUtils.randFloat(-0.02, 0.02),
        THREE.MathUtils.randFloat(-0.02, 0.02),
      ] as [number, number, number],
      speed: THREE.MathUtils.randFloat(0.5, 2.5),
      scale: THREE.MathUtils.randFloat(0.02, 0.05),
    }));
  }, [pillCount]);

  const pads = useMemo<FloatData[]>(() => {
    return new Array(padCount).fill(null).map(() => ({
      position: [
        THREE.MathUtils.randFloatSpread(14),
        THREE.MathUtils.randFloatSpread(10) - 5,
        THREE.MathUtils.randFloatSpread(6) - 3,
      ] as [number, number, number],
      rotation: [Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI] as [
        number,
        number,
        number,
      ],
      rotSpeed: [
        THREE.MathUtils.randFloat(-0.015, 0.015),
        THREE.MathUtils.randFloat(-0.015, 0.015),
        THREE.MathUtils.randFloat(-0.015, 0.015),
      ] as [number, number, number],
      speed: THREE.MathUtils.randFloat(0.4, 1.8),
      scale: THREE.MathUtils.randFloat(0.2, 0.35),
    }));
  }, [padCount]);

  useFrame((state) => {
    if (pillsGroup.current) {
      pillsGroup.current.children.forEach((child, i) => {
        const p = pills[i];
        if (!p) return;
        child.position.y += p.speed * 0.01;
        child.position.x += Math.sin(state.clock.elapsedTime + i) * 0.003;
        child.rotation.x += p.rotSpeed[0];
        child.rotation.y += p.rotSpeed[1];
        child.rotation.z += p.rotSpeed[2];
        if (child.position.y > 6) child.position.y = -6;
      });
    }

    if (padsGroup.current) {
      padsGroup.current.children.forEach((child, i) => {
        const p = pads[i];
        if (!p) return;
        child.position.y += p.speed * 0.01;
        child.position.x += Math.cos(state.clock.elapsedTime * 0.8 + i) * 0.004;
        child.rotation.x += p.rotSpeed[0];
        child.rotation.y += p.rotSpeed[1];
        child.rotation.z += p.rotSpeed[2];
        if (child.position.y > 6) child.position.y = -6;
      });
    }
  });

  return (
    <group>
      <group ref={pillsGroup}>
        {pills.map((data, i) => (
          <mesh
            key={`pill-${i}`}
            position={data.position}
            rotation={data.rotation}
            scale={data.scale}
          >
            <capsuleGeometry args={[1, 2.5, 16, 16]} />
            <meshStandardMaterial color="#10B981" emissive="#10B981" emissiveIntensity={0.6} transparent opacity={0.8} />
          </mesh>
        ))}
      </group>
      <group ref={padsGroup}>
        {pads.map((data, i) => (
          <group
            key={`pad-${i}`}
            position={data.position}
            rotation={data.rotation}
            scale={[data.scale, data.scale, data.scale]}
          >
            <PrescriptionPad />
          </group>
        ))}
      </group>
    </group>
  );
}

function Rig() {
  const { camera, pointer } = useThree();
  useFrame(() => {
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, pointer.x * 0.5, 0.05);
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, pointer.y * 0.5, 0.05);
    camera.lookAt(0, 0, 0);
  });
  return null;
}
