import { Component } from '../ecs/Component';

/**
 * Transform component - holds position, rotation, and scale
 */
export class Transform extends Component {
  public x: number = 0;
  public y: number = 0;
  public z: number = 0;

  public rotationX: number = 0;
  public rotationY: number = 0;
  public rotationZ: number = 0;

  public scaleX: number = 1;
  public scaleY: number = 1;
  public scaleZ: number = 1;

  constructor(x: number = 0, y: number = 0, z: number = 0) {
    super();
    this.x = x;
    this.y = y;
    this.z = z;
  }
}