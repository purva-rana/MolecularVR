import "three-mesh-ui";
declare module "three-mesh-ui" {
  interface Block {
    setupState(options: {
      state: string;
      attributes?: Record<string, unknown>;
      onSet?: () => void;
    }): void;
    setState(state: string): void;
    currentState: string;
  }
  interface Text {
    setupState(options: {
      state: string;
      attributes?: Record<string, unknown>;
      onSet?: () => void;
    }): void;
    setState(state: string): void;
  }
}