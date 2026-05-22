import { Component } from '../ecs/Component';
/**
 * Transform component - holds position, rotation, and scale
 */
export class Transform extends Component {
    constructor(x = 0, y = 0, z = 0) {
        super();
        this.x = 0;
        this.y = 0;
        this.z = 0;
        this.rotationX = 0;
        this.rotationY = 0;
        this.rotationZ = 0;
        this.scaleX = 1;
        this.scaleY = 1;
        this.scaleZ = 1;
        this.x = x;
        this.y = y;
        this.z = z;
    }
}
